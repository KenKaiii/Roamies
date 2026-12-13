package com.doom.mobile

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.TimeUnit

data class ChatTurn(val role: String, val content: String)

class ChatApi {
    private val client = OkHttpClient.Builder()
        .callTimeout(120, TimeUnit.SECONDS)
        .build()

    suspend fun reply(
        baseUrl: String,
        apiKey: String,
        model: String,
        history: List<ChatTurn>
    ): String = withContext(Dispatchers.IO) {
        require(baseUrl.startsWith("https://")) { "Use a secure HTTPS API endpoint." }
        require(apiKey.isNotBlank()) { "Add your provider API key in Settings." }
        require(model.isNotBlank()) { "Enter a model name in Settings." }

        val messages = JSONArray()
        history.forEach { turn ->
            messages.put(JSONObject().put("role", turn.role).put("content", turn.content))
        }
        val payload = JSONObject()
            .put("model", model)
            .put("messages", messages)
        val body = payload.toString().toRequestBody("application/json".toMediaType())
        val endpoint = baseUrl.trimEnd('/') + "/chat/completions"
        val request = Request.Builder().url(endpoint)
            .header("Authorization", "Bearer $apiKey")
            .header("Content-Type", "application/json")
            .post(body).build()

        client.newCall(request).execute().use { response ->
            val raw = response.body?.string().orEmpty()
            if (!response.isSuccessful) {
                val message = runCatching { JSONObject(raw).optJSONObject("error")?.optString("message") }.getOrNull()
                throw IllegalStateException(message?.takeIf { it.isNotBlank() } ?: "Provider request failed (HTTP ${response.code}).")
            }
            val root = JSONObject(raw)
            root.optJSONArray("choices")?.optJSONObject(0)?.optJSONObject("message")
                ?.optString("content")?.takeIf { it.isNotBlank() }
                ?: throw IllegalStateException("The provider returned an empty response.")
        }
    }
}
