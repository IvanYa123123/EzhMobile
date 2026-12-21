package com.ezh.diary.core.teacher

import java.io.IOException
import java.util.concurrent.TimeUnit
import okhttp3.OkHttpClient
import okhttp3.Request

/** Источник данных преподавателей — за интерфейсом, чтобы тесты работали без сети. */
interface TeachersApi {
    /** HTML страницы /teachers; null — сайт недоступен. */
    fun teachersHtml(): String?

    /** ICS расписания преподавателя; null — сайт недоступен или ответ не ICS. */
    fun ics(slug: String): String?
}

/**
 * Живой сайт СевГУ: OkHttp, [attempts] попыток на 429/5xx и сетевые ошибки.
 *
 * Суммарное время синхронного запроса ограничено: [attempts] × [callTimeoutSeconds]
 * плюс паузы (по умолчанию ~20 с). Это меньше 30-секундного таймаута fetch в
 * WebView, поэтому при недоступном сайте сервер успевает вернуть локальный кэш,
 * а не оборванный запрос.
 */
class SevsuTeachersApi(
    private val client: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(CONNECT_TIMEOUT_SECONDS, TimeUnit.SECONDS)
        .build(),
    private val baseUrl: String = "https://schedule.sevsu.ru",
    private val attempts: Int = ATTEMPTS,
    private val callTimeoutSeconds: Long = CALL_TIMEOUT_SECONDS,
    private val connectTimeoutSeconds: Long = CONNECT_TIMEOUT_SECONDS,
    private val readTimeoutSeconds: Long = READ_TIMEOUT_SECONDS,
    private val retryPauseMillis: Long = RETRY_PAUSE_MILLIS,
    private val sleep: (Long) -> Unit = { millis -> Thread.sleep(millis) },
) : TeachersApi {
    override fun teachersHtml(): String? = fetch("$baseUrl/teachers")

    override fun ics(slug: String): String? =
        fetch("$baseUrl/calendar/teacher/$slug")
            ?.takeIf { "BEGIN:VCALENDAR" in it }

    private fun fetch(url: String): String? {
        val http = client.newBuilder()
            .connectTimeout(connectTimeoutSeconds, TimeUnit.SECONDS)
            .readTimeout(readTimeoutSeconds, TimeUnit.SECONDS)
            .callTimeout(callTimeoutSeconds, TimeUnit.SECONDS)
            .build()
        val request = Request.Builder().url(url).header("User-Agent", USER_AGENT).build()
        for (attempt in 1..attempts) {
            try {
                http.newCall(request).execute().use { response ->
                    if (response.code == 200) return response.body?.string()
                    if (response.code !in RETRYABLE_STATUSES) return null
                }
            } catch (e: IOException) {
                // сеть отвалилась или сработал таймаут — повторяем, если попытки остались
            }
            if (attempt < attempts) sleep(retryPauseMillis * attempt)
        }
        return null
    }

    private companion object {
        const val ATTEMPTS = 2
        const val CALL_TIMEOUT_SECONDS = 10L
        const val CONNECT_TIMEOUT_SECONDS = 4L
        const val READ_TIMEOUT_SECONDS = 8L
        const val RETRY_PAUSE_MILLIS = 300L
        val RETRYABLE_STATUSES = setOf(429, 500, 502, 503, 504)
        const val USER_AGENT =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
                "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
    }
}
