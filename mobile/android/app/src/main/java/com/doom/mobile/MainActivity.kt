package com.doom.mobile

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Send
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch

private val Ink = Color(0xFF090B12)
private val Panel = Color(0xFF151A26)
private val Mint = Color(0xFF78FFE2)
private val White = Color(0xFFF4F7FA)

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val secure = SecureStore(this)
        setContent { DoomApp(secure) }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun DoomApp(secure: SecureStore) {
    val scope = rememberCoroutineScope()
    val api = remember { ChatApi() }
    var baseUrl by remember { mutableStateOf(secure.get("base_url").ifBlank { "https://api.openai.com/v1" }) }
    var model by remember { mutableStateOf(secure.get("model").ifBlank { "gpt-4o-mini" }) }
    var apiKey by remember { mutableStateOf(secure.get("api_key")) }
    var draft by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var showSettings by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val turns = remember { mutableStateListOf<ChatTurn>() }

    MaterialTheme(colorScheme = darkColorScheme(
        primary = Mint, background = Ink, surface = Panel,
        onPrimary = Ink, onBackground = White, onSurface = White
    )) {
        Scaffold(containerColor = Ink, topBar = {
            TopAppBar(
                title = {
                    Column {
                        Text("D.O.O.M", fontWeight = FontWeight.Black)
                        Text("YOUR AI COMPANION", style = MaterialTheme.typography.labelSmall, color = Mint)
                    }
                },
                actions = { IconButton(onClick = { showSettings = true }) { Icon(Icons.Default.Settings, "Settings") } },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = Ink, titleContentColor = White)
            )
        }) { padding ->
            Column(Modifier.fillMaxSize().padding(padding).padding(horizontal = 16.dp)) {
                Row(Modifier.fillMaxWidth().padding(vertical = 10.dp), horizontalArrangement = Arrangement.Center) {
                    Surface(color = Panel, shape = RoundedCornerShape(30.dp)) {
                        Text("●  SYSTEM ONLINE", Modifier.padding(horizontal = 14.dp, vertical = 8.dp), color = Mint, style = MaterialTheme.typography.labelSmall)
                    }
                }
                LazyColumn(Modifier.weight(1f).fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp), contentPadding = PaddingValues(vertical = 12.dp)) {
                    if (turns.isEmpty()) item {
                        Column(Modifier.fillMaxWidth().padding(top = 48.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                            Text("◉", color = Mint, style = MaterialTheme.typography.displayLarge)
                            Text("At your service.", color = White, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.SemiBold)
                            Text("Connect a model and start a conversation.", color = Color.LightGray, style = MaterialTheme.typography.bodySmall)
                        }
                    }
                    items(turns) { turn ->
                        val user = turn.role == "user"
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = if (user) Arrangement.End else Arrangement.Start) {
                            Surface(color = if (user) Color(0xFF173A39) else Panel, shape = RoundedCornerShape(18.dp), modifier = Modifier.fillMaxWidth(0.88f)) {
                                Text(turn.content, Modifier.padding(14.dp), color = White)
                            }
                        }
                    }
                    if (busy) item { Text("D.O.O.M is thinking…", color = Mint, style = MaterialTheme.typography.bodySmall) }
                }
                error?.let { Text(it, color = Color(0xFFFF8A8A), style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(bottom = 8.dp)) }
                Row(Modifier.fillMaxWidth().padding(bottom = 14.dp), verticalAlignment = Alignment.CenterVertically) {
                    OutlinedTextField(
                        value = draft, onValueChange = { draft = it }, modifier = Modifier.weight(1f),
                        placeholder = { Text("Ask D.O.O.M anything…") }, maxLines = 4,
                        colors = OutlinedTextFieldDefaults.colors(focusedBorderColor = Mint, unfocusedBorderColor = Panel)
                    )
                    Spacer(Modifier.width(8.dp))
                    FilledIconButton(
                        enabled = draft.isNotBlank() && !busy,
                        onClick = {
                            val text = draft.trim()
                            draft = ""; error = null
                            turns.add(ChatTurn("user", text))
                            busy = true
                            scope.launch {
                                try {
                                    val answer = api.reply(baseUrl, apiKey, model, turns.toList())
                                    turns.add(ChatTurn("assistant", answer))
                                } catch (e: Exception) {
                                    error = e.message ?: "Something went wrong."
                                } finally { busy = false }
                            }
                        },
                        colors = IconButtonDefaults.filledIconButtonColors(containerColor = Mint, contentColor = Ink)
                    ) { Icon(Icons.Default.Send, "Send") }
                }
            }
        }

        if (showSettings) {
            AlertDialog(
                onDismissRequest = { showSettings = false },
                title = { Text("AI provider settings") },
                text = {
                    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        OutlinedTextField(baseUrl, { baseUrl = it }, label = { Text("OpenAI-compatible API URL") }, singleLine = true)
                        OutlinedTextField(model, { model = it }, label = { Text("Model ID") }, singleLine = true)
                        OutlinedTextField(apiKey, { apiKey = it }, label = { Text("API key") }, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password))
                        Text("Credentials are encrypted with Android Keystore on this device.", style = MaterialTheme.typography.bodySmall, color = Color.Gray)
                    }
                },
                confirmButton = {
                    TextButton(onClick = {
                        secure.put("base_url", baseUrl.trim())
                        secure.put("model", model.trim())
                        secure.put("api_key", apiKey.trim())
                        showSettings = false
                    }) { Text("Save") }
                },
                dismissButton = { TextButton(onClick = { showSettings = false }) { Text("Cancel") } }
            )
        }
    }
}
