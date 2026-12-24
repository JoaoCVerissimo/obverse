package app.obverse

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ComputerTest {
    private val token = "Jq3v-0xT_kWm8ZsYb1cRu5NfPa7LhGdE"
    private val link = "http://192.168.1.20:4748/pair?token=$token"

    @Test
    fun `reads the code that Obverse shows`() {
        assertEquals(link, Computer.fromCode(link)?.link)
        assertNotNull(Computer.fromCode("http://10.0.0.7:4748/pair?token=$token"))
        assertNotNull(Computer.fromCode("http://172.20.10.2:4748/pair?token=$token"))
    }

    @Test
    fun `refuses every other code`() {
        for (
            code in listOf(
                "",
                "just some text",
                "https://en.numista.com/catalogue/pieces1.html",
                "http://example.com/pair?token=$token",
                "http://8.8.8.8:4748/pair?token=$token",
                "http://172.32.0.1:4748/pair?token=$token",
                // Looks like a home address, but the computer is evil.example.
                "http://192.168.1.20@evil.example/pair?token=$token",
                "http://192.168.1.20.evil.example/pair?token=$token",
                "http://192.168.1.20:4748/pair",
                "http://192.168.1.20:4748/pair?token=short",
                "http://192.168.1.20:4748/coins?token=$token",
                "javascript:alert(1)",
            )
        ) assertNull(code, Computer.fromCode(code))
    }

    @Test
    fun `keeps other sites out of the app`() {
        val computer = Computer(link)
        assertTrue(computer.owns("http://192.168.1.20:4748/coins/1?x=1"))
        assertFalse(computer.owns("http://192.168.1.20:8080/"))
        assertFalse(computer.owns("https://192.168.1.20:4748/"))
        assertFalse(computer.owns("https://www.cgb.fr/a coin"))
        assertFalse(computer.owns("intent://scan"))
    }
}
