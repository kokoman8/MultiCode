import { run } from './run.ts'
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { cleanEnv } from '../env.ts'

// Static script. Neither chat text nor filenames are passed to PowerShell.
export const recognizeSpeech = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Speech
$installed = [System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers()
if (!$installed.Count) { throw 'Install Windows speech recognition for your language first.' }
$language = $installed | Where-Object { $_.Culture.Name -eq (Get-UICulture).Name } | Select-Object -First 1
if (!$language) { $language = $installed[0] }
try { $engine = [System.Speech.Recognition.SpeechRecognitionEngine]::new($language) }
catch { $engine = [System.Speech.Recognition.SpeechRecognitionEngine]::new() }
try {
  $engine.LoadGrammar([System.Speech.Recognition.DictationGrammar]::new())
  $engine.SetInputToDefaultAudioDevice()
  $result = $engine.Recognize([TimeSpan]::FromSeconds(10))
  if ($result) { [Console]::Write($result.Text) }
} finally { $engine.Dispose() }
`

export function listen(signal: AbortSignal): Promise<string> {
  const file = join(process.env['SystemRoot'] ?? 'C:\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  return new Promise((resolve, reject) => {
    const child = spawn(file, ['-NoProfile', '-NonInteractive', '-Command', recognizeSpeech], {
      env: cleanEnv(), windowsHide: true, signal, timeout: 45000, stdio: ['ignore', 'pipe', 'pipe']
    })
    let text = ''
    child.stdout.setEncoding('utf8').on('data', chunk => { text += chunk })
    child.stderr.resume()
    child.once('error', reject)
    child.once('close', code => {
      if (code !== 0) reject(new Error('Windows could not finish dictation. Check microphone access and the Windows speech language, or press Win+H in the text box.'))
      else if (!text.trim()) reject(new Error('No speech detected. Try again and speak after the microphone turns on.'))
      else resolve(text.trim())
    })
  })
}

const speakText = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Speech
$voice = [System.Speech.Synthesis.SpeechSynthesizer]::new()
try { $voice.Speak([Console]::In.ReadToEnd()) } finally { $voice.Dispose() }
`

export async function speak(text: string, signal: AbortSignal): Promise<void> {
  const file = join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const result = await run(file, ['-NoProfile', '-NonInteractive', '-Command', speakText], { input: text, timeout: 900000, env: cleanEnv(), signal })
  if (result.code !== 0 && !signal.aborted) throw new Error('Windows could not read this reply. Check your local speech voices.')
}

export class Dictation {
  private active?: { owner: number; controller: AbortController } | undefined
  private readonly capture: typeof listen
  constructor(capture = listen) { this.capture = capture }

  start(owner: number): Promise<string> {
    return this.use(owner, this.capture)
  }

  speak(owner: number, text: string): Promise<void> {
    return this.use(owner, signal => speak(text, signal))
  }

  private async use<T>(owner: number, operation: (signal: AbortSignal) => Promise<T>): Promise<T> {
    if (this.active) throw new Error('A voice session is already running.')
    const controller = new AbortController()
    this.active = { owner, controller }
    try {
      return await operation(controller.signal)
    } finally {
      this.active = undefined
    }
  }

  cancel(owner: number): void {
    if (this.active?.owner === owner) this.active.controller.abort()
  }
}
