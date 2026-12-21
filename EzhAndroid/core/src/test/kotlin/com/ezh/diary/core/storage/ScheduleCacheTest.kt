package com.ezh.diary.core.storage

import com.ezh.diary.core.scheduleItem
import java.io.File
import kotlin.io.path.createTempDirectory
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class ScheduleCacheTest {
    private fun tempFile(): File =
        File(createTempDirectory("ezh-cache-test").toFile(), "schedule.json")

    private fun listOfDates(vararg dates: String, lesson: String = "Математика") =
        dates.flatMap { date ->
            listOf(
                scheduleItem(date, lesson = lesson, timeRange = "08:30 - 10:00"),
                scheduleItem(date, lesson = lesson, timeRange = "10:10 - 11:40"),
            )
        }

    @Test
    fun `saves and reads schedule`() {
        val cache = ScheduleCache()
        val file = tempFile()
        val items = listOfDates("2026-11-10", "2026-11-12")
        assertTrue(cache.save(file, items))
        assertEquals(4, cache.read(file)?.size)
    }

    @Test
    fun `shorter list that ends earlier does not overwrite cache`() {
        val cache = ScheduleCache()
        val file = tempFile()
        val full = listOfDates("2026-11-10", "2026-11-12", "2026-12-01", "2027-01-11", "2027-01-23")
        assertTrue(cache.save(file, full))

        // Обрезок: пар меньше 90%, последняя дата раньше — кэш должен остаться прежним.
        val truncated = listOfDates("2026-11-10")
        assertFalse(cache.save(file, truncated))
        assertEquals(full.size, cache.read(file)?.size)
        assertEquals("2027-01-23", cache.read(file)?.last()?.get("date")?.toString()?.trim('"'))
    }

    @Test
    fun `shorter list with later end date replaces cache`() {
        val cache = ScheduleCache()
        val file = tempFile()
        val old = listOfDates("2026-11-10", "2026-11-12", "2026-12-01", "2026-12-02", "2026-12-03")
        assertTrue(cache.save(file, old))

        // Семестр «сдвинулся»: пар меньше 90%, но появились более поздние экзамены.
        val updated = listOfDates("2026-11-10", "2027-01-11", "2027-01-23")
        assertTrue(cache.save(file, updated))
        assertEquals(updated.size, cache.read(file)?.size)
        assertEquals("2027-01-23", cache.read(file)?.last()?.get("date")?.toString()?.trim('"'))
    }

    @Test
    fun `empty list is ignored`() {
        val cache = ScheduleCache()
        val file = tempFile()
        val items = listOfDates("2026-11-10", "2026-11-12")
        assertTrue(cache.save(file, items))
        assertTrue(cache.save(file, emptyList()))
        assertEquals(items.size, cache.read(file)?.size)
    }
}
