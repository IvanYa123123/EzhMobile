package com.ezh.diary.core.planner

import java.io.File
import java.time.LocalDate
import java.util.concurrent.atomic.AtomicInteger
import java.util.zip.GZIPInputStream
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PlannerTest {
    @Test
    fun semesterMatchesFlaskVersion() {
        for (subgroup in listOf("0", "1")) {
            val golden = fixtureJson("golden/semester_pin_sub$subgroup.json") as JsonObject
            val expected = golden["schedule"] as JsonArray

            val planner = Planner(FixtureApi("schedule_pin-b-24-2-o"))
            val result = planner.semesterSchedule("ПИН/б-24-2-о", subgroup)

            assertEquals("subgroup=$subgroup: количество пар", expected.size, result.schedule.size)
            assertEquals("subgroup=$subgroup: содержимое", expected, JsonArray(result.schedule))
            assertEquals("subgroup=$subgroup: exhausted", false, result.exhausted)
        }
    }

    @Test
    fun budgetExhaustionStopsFetching() {
        // Недели теперь качаются параллельно, поэтому счётчик должен быть
        // потокобезопасным — иначе тест «теряет» вызовы из воркеров.
        val calls = AtomicInteger(0)
        var nanos = 0L
        val api = ScheduleApi { _, _ ->
            calls.incrementAndGet()
            emptyList()
        }
        // Каждый вызов часов прибавляет 3 с: 4 недели успевают, на 5-й бюджет исчерпан.
        val planner = Planner(api) {
            nanos.also { nanos += 3_000_000_000L }
        }

        val result = planner.semesterSchedule("любая", maxWeeks = 25, budgetSeconds = 22.0)

        assertTrue(result.exhausted)
        assertEquals(4, calls.get())
        assertTrue(result.schedule.isEmpty())
    }

    @Test
    fun parallelFetchLoadsJanuaryExamsWithinBudget() {
        val calls = AtomicInteger(0)
        val api = ScheduleApi { _, week ->
            calls.incrementAndGet()
            Thread.sleep(WEEK_DELAY_MS)
            examWeek(week)
        }
        val planner = Planner(api)

        val started = System.nanoTime()
        val result = planner.semesterSchedule(GROUP, "0", maxWeeks = 21)
        val elapsedSeconds = (System.nanoTime() - started) / 1e9

        // Старый последовательный код к 19-й неделе тратит 18 * 0.8 = 14.4 с,
        // упирается в бюджет 22 − 8 = 14 с и не возвращает недели 20–21.
        assertFalse("загрузка не должна упираться в бюджет", result.exhausted)
        assertTrue(
            "21 неделя с задержкой ${WEEK_DELAY_MS} мс должна грузиться параллельно, а не ${elapsedSeconds}с",
            elapsedSeconds < 10.0,
        )
        assertEquals("должны быть запрошены все 21 неделя", 21, calls.get())
        assertEquals(45, result.schedule.size)

        val dates = result.schedule.map { it.string("date") }
        assertEquals(36, dates.count { it.startsWith("2026-") })
        assertEquals(
            listOf(
                "2027-01-11", "2027-01-11", "2027-01-12", "2027-01-13", "2027-01-14",
                "2027-01-18", "2027-01-22", "2027-01-23", "2027-01-23",
            ),
            dates.filter { it.startsWith("2027-01") }.sorted(),
        )
        // Пустая 19-я неделя не должна экстраполироваться в январь.
        assertFalse(dates.any { it == "2027-01-04" || it == "2027-01-05" || it == "2027-01-06" })

        val byLesson = result.schedule.associateBy { it.string("lesson") }
        assertEquals("Экзамен/Зачет", byLesson.getValue("Зачет").string("type_name"))
        assertEquals("Диф. зачет", byLesson.getValue("Диф. зачет").string("type_name"))
        assertEquals("Консультация", byLesson.getValue("Консультация").string("type_name"))
        assertEquals("Экзамен", byLesson.getValue("Экзамен").string("type_name"))
    }

    @Test
    fun examsKeepOnlyOwnAndCommonSubgroup() {
        val planner = Planner(ScheduleApi { _, week -> examWeek(week) })

        val result = planner.semesterSchedule(GROUP, "1", maxWeeks = 21)

        assertFalse(result.exhausted)
        assertEquals(setOf("0", "1"), result.schedule.map { it.string("subgroup") }.toSet())
        // 9 нечётных недель × 1 пара + 9 чётных × 2 пары = 27 обычных пар.
        assertEquals(27, result.schedule.count { it.string("date").startsWith("2026-") })
        val january = result.schedule.filter { it.string("date").startsWith("2027-01") }
        assertEquals(
            listOf("2027-01-11", "2027-01-11", "2027-01-12", "2027-01-18", "2027-01-22", "2027-01-23"),
            january.map { it.string("date") }.sorted(),
        )
        assertTrue(january.any { it.string("type_name") == "Экзамен" && it.string("subgroup") == "1" })
        assertTrue(january.any { it.string("type_name") == "Консультация" })
        assertFalse("чужая группа не должна попасть в расписание", january.any { it.string("date") == "2027-01-14" })
    }

    @Test
    fun hungWeekIsCutByRealDeadline() {
        val api = ScheduleApi { _, _ ->
            Thread.sleep(5_000)
            emptyList()
        }
        val planner = Planner(api)

        val started = System.nanoTime()
        // Бюджет 8.5 − резерв 8 = 0.5 с на ожидание.
        val result = planner.semesterSchedule("любая", maxWeeks = 21, budgetSeconds = 8.5)
        val elapsedSeconds = (System.nanoTime() - started) / 1e9

        assertTrue(result.exhausted)
        assertTrue(result.schedule.isEmpty())
        assertTrue(
            "зависшая неделя не должна держать запрос дольше окна ожидания: ${elapsedSeconds}с",
            elapsedSeconds < 3.0,
        )
    }

    /** 21 неделя как в живом API 21.12.2026: обычные 1–18, пустая 19, экзамены 20–21. */
    private fun examWeek(week: Int): List<JsonObject> = when (week) {
        in 1..18 -> regularWeek(week)
        19 -> emptyList()
        20 -> listOf(
            item("2027-01-11", 1, "0", 3, "Зачет"),
            item("2027-01-11", 2, "1", 4, "Диф. зачет"),
            item("2027-01-12", 2, "1", 5, "Консультация"),
            item("2027-01-13", 3, "2", 6, "Экзамен"),
            item("2027-01-14", 4, "ЛИТС/б-24-1-о", 2, "Чужая группа"),
        )
        21 -> listOf(
            item("2027-01-18", 1, "0", 6, "Экзамен"),
            item("2027-01-22", 2, "1", 5, "Консультация"),
            item("2027-01-23", 3, "2", 6, "Экзамен"),
            item("2027-01-23", 4, "1", 6, "Экзамен"),
        )
        else -> emptyList()
    }

    private fun regularWeek(week: Int): List<JsonObject> {
        val monday = LocalDate.of(2026, 8, 31).plusWeeks((week - 1).toLong())
        return listOf(
            item(monday.toString(), 3, "0", 2, "ПЗ общая"),
            if (week % 2 == 0) {
                item(monday.plusDays(1).toString(), 2, "1", 1, "ЛЗ первая подгруппа")
            } else {
                item(monday.plusDays(2).toString(), 4, "2", 0, "Лекция вторая подгруппа")
            },
        )
    }

    private fun item(date: String, n: Int, subgroup: String, type: Int, lesson: String): JsonObject =
        buildJsonObject {
            put("date", date)
            put("n", n)
            put("subgroup", subgroup)
            put("type", type)
            put("lesson", lesson)
            put("teacher", "Преподаватель")
            put("location", "ауд. 1")
        }

    private fun JsonObject.string(key: String): String =
        (this[key] as? JsonPrimitive)?.contentOrNull.orEmpty()

    private class FixtureApi(private val prefix: String) : ScheduleApi {
        override fun week(group: String, week: Int): List<JsonObject> {
            val name = prefix + "_w" + week.toString().padStart(2, '0') + ".json.gz"
            val file = File(fixturesDir(), "site/" + name)
            if (!file.exists()) return emptyList()
            val text = GZIPInputStream(file.inputStream()).bufferedReader().readText()
            val root = Json.parseToJsonElement(text) as JsonObject
            return (root["schedule"] as? JsonArray)?.filterIsInstance<JsonObject>() ?: emptyList()
        }
    }

    private fun fixtureJson(relativePath: String): kotlinx.serialization.json.JsonElement =
        Json.parseToJsonElement(File(fixturesDir(), relativePath).readText())

    companion object {
        private const val GROUP = "ПИН/б-24-2-о"
        private const val WEEK_DELAY_MS = 800L

        /** :core:test запускается из каталога модуля (EzhAndroid/core). */
        private fun fixturesDir(): File {
            val moduleDir = File("").absoluteFile
            val candidates = listOf(
                File(moduleDir, "../../tests/fixtures"),
                File(moduleDir, "../tests/fixtures"),
                File(moduleDir, "tests/fixtures"),
            )
            return candidates.firstOrNull { it.isDirectory }
                ?: error("каталог tests/fixtures не найден; искали: " + candidates)
        }
    }
}
