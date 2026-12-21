package com.ezh.diary.core.teacher

import com.ezh.diary.core.EzhJson
import com.ezh.diary.core.FakeTeachersApi
import com.ezh.diary.core.fixturesDir
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import java.util.zip.GZIPInputStream
import kotlin.concurrent.thread
import kotlin.io.path.createTempDirectory
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertTrue
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put

class TeacherServiceTest {
    private val nowMillis = 1_700_000_000_000L

    private fun fixture(name: String): String {
        val dir = assertNotNull(fixturesDir(), "не найден tests/fixtures")
        val file = File(dir, "site/$name")
        return GZIPInputStream(file.inputStream()).bufferedReader(Charsets.UTF_8).readText()
    }

    private fun service(
        api: TeachersApi,
        dir: File,
        clock: () -> Long = { nowMillis },
        background: ((() -> Unit) -> Unit) = {},
    ) = TeacherService(
        api = api,
        teachersFile = File(dir, "teachers.json"),
        schedulesDir = File(dir, "teacher_schedules"),
        clock = clock,
        background = background,
        sleep = {},
    )

    private fun smallIcs(topic: String = "Физика"): String = """
        BEGIN:VCALENDAR
        BEGIN:VEVENT
        DTSTART:20260907T083000
        DTEND:20260907T100000
        SUMMARY:$topic (ПЗ)
        LOCATION:I-101
        DESCRIPTION:Группа: ИВТ/б-24-1-о
        END:VEVENT
        END:VCALENDAR
    """.trimIndent()

    /** Пишет локальный кэш расписания; null в [ageSeconds] — без .meta.json. */
    private fun writeScheduleCache(dir: File, slug: String, ics: String, ageSeconds: Double?) {
        val schedules = File(dir, "teacher_schedules").apply { mkdirs() }
        File(schedules, "$slug.ics").writeText(ics)
        if (ageSeconds != null) {
            File(schedules, "$slug.meta.json").writeText(
                """{"updated_at": ${nowMillis / 1000.0 - ageSeconds}}""",
            )
        }
    }

    private fun metaUpdatedAt(dir: File, slug: String): Double? {
        val file = File(dir, "teacher_schedules/$slug.meta.json")
        val root = EzhJson.parseToJsonElement(file.readText()).jsonObject
        return (root["updated_at"] as? JsonPrimitive)?.doubleOrNull
    }

    private class BlockingIcsApi(private val icsText: String, private val fail: Boolean = false) : TeachersApi {
        val calls = AtomicInteger(0)
        val entered = CountDownLatch(1)
        val release = CountDownLatch(1)

        override fun teachersHtml(): String? = null

        override fun ics(slug: String): String? {
            calls.incrementAndGet()
            entered.countDown()
            release.await(3, TimeUnit.SECONDS)
            if (fail) throw RuntimeException("сеть недоступна")
            return icsText
        }
    }

    private fun writeTeachersCache(file: File, ageSeconds: Long, items: List<Teacher>) {
        file.writeText(
            EzhJson.encodeToString(
                kotlinx.serialization.json.JsonElement.serializer(),
                buildJsonObject {
                    put("updated_at", JsonPrimitive(nowMillis / 1000.0 - ageSeconds))
                    put("items", kotlinx.serialization.json.JsonArray(items.map {
                        buildJsonObject {
                            put("name", JsonPrimitive(it.name))
                            put("slug", JsonPrimitive(it.slug))
                        }
                    }))
                },
            ),
        )
    }

    @Test
    fun staleCacheIsReturnedImmediatelyAndRefreshGoesToBackground() {
        val dir = createTempDirectory("teacher-service").toFile()
        val cache = File(dir, "teachers.json")
        val teacher = Teacher("Абаев Евгений Александрович", "abaev-evgenij-aleksandrovich")
        writeTeachersCache(cache, ageSeconds = 2 * 24 * 3600, items = listOf(teacher))
        val api = FakeTeachersApi(html = "<html></html>")
        var backgroundTask: (() -> Unit)? = null

        val items = service(api, dir) { backgroundTask = it }.teachers(force = false)

        assertEquals(listOf(teacher), items)
        assertEquals(0, api.htmlCalls, "без сети не должно быть синхронного запроса")
        assertNotNull(backgroundTask, "обновление должно уйти в фон")
    }

    @Test
    fun freshCacheIsUsedWithoutAnyRequest() {
        val dir = createTempDirectory("teacher-service").toFile()
        val cache = File(dir, "teachers.json")
        val teacher = Teacher("Абаев Евгений Александрович", "abaev-evgenij-aleksandrovich")
        writeTeachersCache(cache, ageSeconds = 60, items = listOf(teacher))
        val api = FakeTeachersApi(html = "<html></html>")
        var backgroundTask: (() -> Unit)? = null

        val items = service(api, dir) { backgroundTask = it }.teachers(force = false)

        assertEquals(listOf(teacher), items)
        assertEquals(0, api.htmlCalls)
        assertEquals(null, backgroundTask)
    }

    @Test
    fun forceFetchesSiteAndRewritesCache() {
        val dir = createTempDirectory("teacher-service").toFile()
        val html = """
            <ul>
              <li><div class="teacher-name">Абаев Евгений Александрович</div>
                  <a href="/teachers/abaev-evgenij-aleksandrovich">Открыть расписание</a></li>
              <li><div>Вакансия УПП</div><a href="/teachers/vakansiya-upp">Открыть расписание</a></li>
            </ul>
        """.trimIndent()
        val api = FakeTeachersApi(html = html)

        val items = service(api, dir).teachers(force = true)

        assertEquals(1, items.size)
        assertEquals("abaev-evgenij-aleksandrovich", items.single().slug)
        assertEquals(1, api.htmlCalls)

        // Повторный вызов без force уже берёт свежий кэш, не дёргая сайт.
        val again = service(api, dir).teachers(force = false)
        assertEquals(items, again)
        assertEquals(1, api.htmlCalls)
        val saved = File(dir, "teachers.json").readText()
        assertTrue(saved.contains("abaev-evgenij-aleksandrovich"))
    }

    @Test
    fun failedFetchKeepsOldCacheEvenWhenForced() {
        val dir = createTempDirectory("teacher-service").toFile()
        val teacher = Teacher("Абаев Евгений Александрович", "abaev-evgenij-aleksandrovich")
        writeTeachersCache(File(dir, "teachers.json"), ageSeconds = 10, items = listOf(teacher))
        val api = FakeTeachersApi(html = null)

        val items = service(api, dir).teachers(force = true)

        assertEquals(listOf(teacher), items)
        assertEquals(1, api.htmlCalls)
    }

    @Test
    fun scheduleUsesFreshCacheWithoutNetwork() {
        val dir = createTempDirectory("teacher-service").toFile()
        val schedules = File(dir, "teacher_schedules").apply { mkdirs() }
        val slug = "abaev-evgenij-aleksandrovich"
        File(schedules, "$slug.ics").writeText(fixture("teacher_${slug}.ics.gz"))
        File(schedules, "$slug.meta.json").writeText(
            """{"updated_at": ${nowMillis / 1000.0}}""",
        )
        val api = FakeTeachersApi()

        val lessons = service(api, dir).schedule(slug, force = false)

        assertEquals(600, lessons.size)
        assertEquals(0, api.icsCalls)
    }

    @Test
    fun scheduleForceDownloadsAndCachesIcs() {
        val dir = createTempDirectory("teacher-service").toFile()
        val slug = "abaev-evgenij-aleksandrovich"
        val api = FakeTeachersApi(ics = fixture("teacher_${slug}.ics.gz"))
        val service = service(api, dir)

        val lessons = service.schedule(slug, force = true)

        assertEquals(600, lessons.size)
        assertEquals(1, api.icsCalls)
        assertTrue(File(dir, "teacher_schedules/$slug.ics").exists())
        assertTrue(File(dir, "teacher_schedules/$slug.meta.json").exists())

        api.ics = null
        assertEquals(600, service.schedule(slug, force = false).size)
    }

    @Test
    fun invalidSlugAndMissingCacheGiveEmptyList() {
        val dir = createTempDirectory("teacher-service").toFile()
        val api = FakeTeachersApi()
        val service = service(api, dir)

        assertEquals(emptyList(), service.schedule("../etc/passwd", force = true))
        assertEquals(emptyList(), service.schedule("", force = false))
        assertEquals(emptyList(), service.schedule("no-cache-teacher", force = false))
        assertEquals(1, api.icsCalls, "валидный slug без кэша — один запрос на сайт")
    }

    @Test
    fun staleScheduleCacheIsServedImmediatelyAndRefreshesOnceInBackground() {
        val dir = createTempDirectory("teacher-service").toFile()
        val slug = "abaev-evgenij-aleksandrovich"
        writeScheduleCache(dir, slug, smallIcs("Физика"), ageSeconds = 2 * 24 * 3600.0)
        val api = FakeTeachersApi(ics = smallIcs("Химия"))
        val tasks = mutableListOf<() -> Unit>()
        val service = service(api, dir) { tasks += it }

        val startedAt = System.nanoTime()
        val lessons = service.schedule(slug, force = false)
        val elapsedMillis = (System.nanoTime() - startedAt) / 1_000_000

        assertEquals(listOf("Физика"), lessons.map { it.lesson }, "просроченный кэш должен вернуться как есть")
        assertEquals(0, api.icsCalls, "ожидание сети недопустимо при наличии кэша")
        assertEquals(1, tasks.size, "устаревший кэш должен ставить фоновое обновление")
        assertTrue(elapsedMillis < 1_000, "кэш должен отдаваться мгновенно, а не за $elapsedMillis мс")

        // Пока фоновая попытка ещё не завершилась, повторный запрос не плодит дублей.
        assertEquals(listOf("Физика"), service.schedule(slug, force = false).map { it.lesson })
        assertEquals(1, tasks.size, "на один slug — не больше одной фоновой попытки")
        assertEquals(0, api.icsCalls)

        tasks.single()()

        assertEquals(1, api.icsCalls)
        assertEquals(listOf("Химия"), service.schedule(slug, force = false).map { it.lesson })
        assertEquals(1, api.icsCalls, "обновлённый кэш уже свежий — новых запросов нет")
        assertTrue(File(dir, "teacher_schedules/$slug.ics").readText().contains("Химия"))
        assertEquals(nowMillis / 1000.0, metaUpdatedAt(dir, slug), "метаданные должны обновиться")
    }

    @Test
    fun failedBackgroundRefreshKeepsOldCacheAndAllowsNextAttempt() {
        val dir = createTempDirectory("teacher-service").toFile()
        val slug = "abaev-evgenij-aleksandrovich"
        writeScheduleCache(dir, slug, smallIcs("Физика"), ageSeconds = 7 * 3600.0)
        val api = FakeTeachersApi(ics = null)
        val tasks = mutableListOf<() -> Unit>()
        val service = service(api, dir) { tasks += it }
        val oldUpdatedAt = metaUpdatedAt(dir, slug)

        assertEquals(listOf("Физика"), service.schedule(slug, force = false).map { it.lesson })
        assertEquals(1, tasks.size)
        tasks.removeAt(0)()

        assertEquals(1, api.icsCalls)
        assertEquals(listOf("Физика"), service.schedule(slug, force = false).map { it.lesson })
        assertEquals(1, tasks.size, "после неудачной попытки следующий запрос снова может её запустить")
        assertTrue(File(dir, "teacher_schedules/$slug.ics").readText().contains("Физика"))
        assertEquals(oldUpdatedAt, metaUpdatedAt(dir, slug), "неудачная попытка не должна трогать метаданные")
    }

    @Test
    fun backgroundRefreshExceptionKeepsCacheAndReleasesInFlightGuard() {
        val dir = createTempDirectory("teacher-service").toFile()
        val slug = "abaev-evgenij-aleksandrovich"
        writeScheduleCache(dir, slug, smallIcs("Физика"), ageSeconds = 8 * 3600.0)
        val api = BlockingIcsApi(smallIcs("Химия"), fail = true)
        api.release.countDown()
        val tasks = mutableListOf<() -> Unit>()
        val service = service(api, dir) { tasks += it }

        assertEquals(listOf("Физика"), service.schedule(slug, force = false).map { it.lesson })
        assertEquals(1, tasks.size)
        tasks.removeAt(0)()

        assertEquals(1, api.calls.get())
        assertEquals(listOf("Физика"), service.schedule(slug, force = false).map { it.lesson })
        assertEquals(1, tasks.size, "исключение в фоне не должно навсегда блокировать обновление slug")
    }

    @Test
    fun forceOfflineReturnsCachedScheduleQuickly() {
        val dir = createTempDirectory("teacher-service").toFile()
        val slug = "abaev-evgenij-aleksandrovich"
        writeScheduleCache(dir, slug, smallIcs("Физика"), ageSeconds = 2 * 24 * 3600.0)
        val api = FakeTeachersApi(ics = null)
        val service = service(api, dir)

        val startedAt = System.nanoTime()
        val lessons = service.schedule(slug, force = true)
        val elapsedMillis = (System.nanoTime() - startedAt) / 1_000_000

        assertEquals(listOf("Физика"), lessons.map { it.lesson }, "force при недоступной сети не должен отдавать пусто")
        assertEquals(1, api.icsCalls, "force обязан попытаться сходить в сеть")
        assertTrue(elapsedMillis < 2_000, "force-запрос не должен зависать (было $elapsedMillis мс)")
        assertTrue(File(dir, "teacher_schedules/$slug.ics").readText().contains("Физика"))
    }

    @Test
    fun forceNetworkExceptionReturnsCachedSchedule() {
        val dir = createTempDirectory("teacher-service").toFile()
        val slug = "abaev-evgenij-aleksandrovich"
        writeScheduleCache(dir, slug, smallIcs("Физика"), ageSeconds = 2 * 24 * 3600.0)
        val api = BlockingIcsApi(smallIcs("Химия"), fail = true).apply { release.countDown() }
        val service = service(api, dir)

        assertEquals(listOf("Физика"), service.schedule(slug, force = true).map { it.lesson })
        assertEquals(1, api.calls.get())
    }

    @Test
    fun missingCacheOfflineGivesEmptyListWithoutException() {
        val dir = createTempDirectory("teacher-service").toFile()
        val api = FakeTeachersApi(ics = null)
        val service = service(api, dir)

        assertEquals(emptyList(), service.schedule("abaev-evgenij-aleksandrovich", force = false))
        assertEquals(emptyList(), service.schedule("abaev-evgenij-aleksandrovich", force = true))
        assertEquals(2, api.icsCalls)
    }

    @Test
    fun successfulForceRefreshUpdatesIcsAndMeta() {
        val dir = createTempDirectory("teacher-service").toFile()
        val slug = "abaev-evgenij-aleksandrovich"
        writeScheduleCache(dir, slug, smallIcs("Физика"), ageSeconds = 10 * 3600.0)
        val api = FakeTeachersApi(ics = smallIcs("Химия"))
        val service = service(api, dir)

        val lessons = service.schedule(slug, force = true)

        assertEquals(listOf("Химия"), lessons.map { it.lesson })
        assertEquals(1, api.icsCalls)
        assertTrue(File(dir, "teacher_schedules/$slug.ics").readText().contains("Химия"))
        assertEquals(nowMillis / 1000.0, metaUpdatedAt(dir, slug))
        // Кэш стал свежим: обычный запрос больше не идёт в сеть.
        assertEquals(listOf("Химия"), service.schedule(slug, force = false).map { it.lesson })
        assertEquals(1, api.icsCalls)
    }

    @Test
    fun cacheWithoutMetaIsStillServedAndRefreshedInBackground() {
        val dir = createTempDirectory("teacher-service").toFile()
        val slug = "abaev-evgenij-aleksandrovich"
        writeScheduleCache(dir, slug, smallIcs("Физика"), ageSeconds = null)
        val api = FakeTeachersApi(ics = smallIcs("Химия"))
        val tasks = mutableListOf<() -> Unit>()
        val service = service(api, dir) { tasks += it }

        val lessons = service.schedule(slug, force = false)

        assertEquals(listOf("Физика"), lessons.map { it.lesson })
        assertEquals(0, api.icsCalls)
        assertEquals(1, tasks.size)
        tasks.single()()
        assertEquals(nowMillis / 1000.0, metaUpdatedAt(dir, slug))
    }

    @Test
    fun freshCacheDoesNotScheduleBackgroundRefresh() {
        val dir = createTempDirectory("teacher-service").toFile()
        val slug = "abaev-evgenij-aleksandrovich"
        writeScheduleCache(dir, slug, smallIcs("Физика"), ageSeconds = 60.0)
        val api = FakeTeachersApi(ics = smallIcs("Химия"))
        val tasks = mutableListOf<() -> Unit>()

        val lessons = service(api, dir) { tasks += it }.schedule(slug, force = false)

        assertEquals(listOf("Физика"), lessons.map { it.lesson })
        assertEquals(0, api.icsCalls)
        assertTrue(tasks.isEmpty(), "свежий кэш не нужно обновлять")
    }

    @Test
    fun concurrentScheduleReadsTriggerSingleBackgroundRefresh() {
        val dir = createTempDirectory("teacher-service").toFile()
        val slug = "abaev-evgenij-aleksandrovich"
        writeScheduleCache(dir, slug, smallIcs("Физика"), ageSeconds = 2 * 24 * 3600.0)
        val api = BlockingIcsApi(smallIcs("Химия"))
        val service = service(api, dir) { task -> thread(isDaemon = true, name = "test-teacher-bg") { task() } }

        try {
            assertEquals(listOf("Физика"), service.schedule(slug, force = false).map { it.lesson })
            assertTrue(api.entered.await(2, TimeUnit.SECONDS), "фоновая попытка должна начаться")

            val readers = 8
            val ready = CountDownLatch(readers)
            val results = java.util.Collections.synchronizedList(mutableListOf<List<String>>())
            repeat(readers) {
                thread(isDaemon = true) {
                    ready.countDown()
                    results += service.schedule(slug, force = false).map { it.lesson }
                    Unit
                }
            }
            assertTrue(ready.await(2, TimeUnit.SECONDS))
            val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5)
            while (results.size < readers && System.nanoTime() < deadline) Thread.sleep(5)

            assertEquals(readers, results.size)
            assertTrue(results.all { it == listOf("Физика") }, "параллельные запросы получают кэш: $results")
            assertEquals(1, api.calls.get(), "на один slug должна быть одна сетевая попытка")
        } finally {
            api.release.countDown()
        }

        val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5)
        var refreshed = false
        while (!refreshed && System.nanoTime() < deadline) {
            refreshed = File(dir, "teacher_schedules/$slug.ics").readText().contains("Химия")
            if (!refreshed) Thread.sleep(5)
        }
        assertTrue(refreshed, "фоновая попытка должна обновить кэш")
        assertEquals(1, api.calls.get())
        assertEquals(listOf("Химия"), service.schedule(slug, force = false).map { it.lesson })
        assertEquals(1, api.calls.get())
    }

    @Test
    fun teachersOfflineNeverLoseCachedListWhenNetworkUnavailableOrThrows() {
        val dir = createTempDirectory("teacher-service").toFile()
        val cache = File(dir, "teachers.json")
        val teacher = Teacher("Абаев Евгений Александрович", "abaev-evgenij-aleksandrovich")
        writeTeachersCache(cache, ageSeconds = 2 * 24 * 3600, items = listOf(teacher))

        // Сеть вернула null — список остаётся, фоновое обновление не затирает кэш.
        val offline = FakeTeachersApi(html = null)
        val stale = service(offline, dir) { it() }.teachers(force = false)
        assertEquals(listOf(teacher), stale)
        assertEquals(1, offline.htmlCalls)
        assertEquals(listOf(teacher), service(offline, dir) { it() }.teachers(force = true))

        // Сеть бросила исключение — ни force, ни фон не должны ронять запрос и терять список.
        var thrown = 0
        val failing = object : TeachersApi {
            override fun teachersHtml(): String? {
                thrown++
                throw RuntimeException("нет сети")
            }

            override fun ics(slug: String): String? = null
        }
        assertEquals(listOf(teacher), service(failing, dir) { it() }.teachers(force = false))
        assertEquals(listOf(teacher), service(failing, dir) { it() }.teachers(force = true))
        assertEquals(2, thrown)
        assertTrue(cache.readText().contains("abaev-evgenij-aleksandrovich"))

        // Кэша нет — пустой список без исключения.
        val emptyDir = createTempDirectory("teacher-service").toFile()
        assertEquals(emptyList(), service(failing, emptyDir) { it() }.teachers(force = false))
        assertEquals(emptyList(), service(offline, emptyDir) { it() }.teachers(force = true))
    }
}
