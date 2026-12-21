package com.ezh.diary.core.teacher

import java.io.IOException
import java.net.InetAddress
import java.net.ServerSocket
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread
import kotlin.test.Test
import kotlin.test.assertNull
import kotlin.test.assertTrue
import okhttp3.OkHttpClient

class SevsuTeachersApiTest {
    @Test
    fun hangingSiteIsBoundedByCallTimeoutAndGivesNull() {
        val server = ServerSocket(0, 1, InetAddress.getByName("127.0.0.1"))
        val release = CountDownLatch(1)
        val accepted = CountDownLatch(1)
        val acceptor = thread(isDaemon = true, name = "hanging-http") {
            try {
                server.accept().use { socket ->
                    accepted.countDown()
                    try {
                        socket.getInputStream().read(ByteArray(1024))
                    } catch (_: IOException) {
                        // клиент мог закрыть соединение раньше
                    }
                    release.await(10, TimeUnit.SECONDS)
                }
            } catch (_: IOException) {
                // сервер закрыт из finally
            }
        }
        // «Сайт» принимает соединение и молчит. callTimeout=1с и 2 попытки
        // должны уложить запрос в ~2с с паузой 10мс, а не держать 25с×3.
        val api = SevsuTeachersApi(
            client = OkHttpClient(),
            baseUrl = "http://127.0.0.1:${server.localPort}",
            attempts = 2,
            callTimeoutSeconds = 1,
            connectTimeoutSeconds = 1,
            readTimeoutSeconds = 1,
            retryPauseMillis = 10,
            sleep = {},
        )
        val startedAt = System.nanoTime()
        var elapsedMillis = -1L
        try {
            val result = api.ics("abaev-evgenij-aleksandrovich")
            elapsedMillis = (System.nanoTime() - startedAt) / 1_000_000
            assertNull(result, "зависший сайт не должен давать ICS")
        } finally {
            if (elapsedMillis < 0) elapsedMillis = (System.nanoTime() - startedAt) / 1_000_000
            release.countDown()
            server.close()
            acceptor.join(2_000)
        }
        assertTrue(accepted.await(0, TimeUnit.MILLISECONDS), "запрос должен был дойти до сервера")
        assertTrue(
            elapsedMillis in 1_500..5_000,
            "две попытки с callTimeout=1с должны уложиться в ~2с, а не в $elapsedMillis мс",
        )
    }
}
