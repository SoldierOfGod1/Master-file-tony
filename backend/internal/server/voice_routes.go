package server

import (
	"context"
	"fmt"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"unicode/utf8"
)

const voiceTextLimit = 500

// RegisterVoiceRoutes serves a WAV for ?text= so the console analyser
// hears real samples. speechSynthesis cannot be routed into an AnalyserNode.
func RegisterVoiceRoutes(mux *http.ServeMux, api *API) {
	mux.HandleFunc("GET /api/v1/voice/speak", api.handleVoiceSpeak)
}

func (a *API) handleVoiceSpeak(w http.ResponseWriter, r *http.Request) {
	text := strings.TrimSpace(r.URL.Query().Get("text"))
	if text == "" {
		jsonError(w, http.StatusBadRequest, "text is required")
		return
	}
	if utf8.RuneCountInString(text) > voiceTextLimit {
		jsonError(w, http.StatusBadRequest, "text is too long")
		return
	}
	if runtime.GOOS != "windows" {
		jsonError(w, http.StatusServiceUnavailable, "voice synthesis is available on Windows")
		return
	}

	wav, err := synthesizeWAV(r.Context(), text)
	if err != nil {
		jsonError(w, http.StatusBadGateway, "voice synthesis failed")
		return
	}
	w.Header().Set("Content-Type", "audio/wav")
	w.Header().Set("Cache-Control", "no-store")
	_, _ = w.Write(wav)
}

// synthesizeWAV renders text with the Windows speech API and returns a WAV.
// The spoken text is passed in a file, never on the command line.
func synthesizeWAV(ctx context.Context, text string) ([]byte, error) {
	dir, err := os.MkdirTemp("", "sog-tts-")
	if err != nil {
		return nil, err
	}
	defer os.RemoveAll(dir)

	textPath := filepath.Join(dir, "in.txt")
	wavPath := filepath.Join(dir, "out.wav")
	if err := os.WriteFile(textPath, []byte(text), 0o600); err != nil {
		return nil, err
	}

	script := `$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
$synth.Rate = -1
$spoken = [System.IO.File]::ReadAllText($env:SOG_TTS_TEXT, [System.Text.Encoding]::UTF8)
$synth.SetOutputToWaveFile($env:SOG_TTS_WAV)
$synth.Speak($spoken)
$synth.Dispose()`

	cmd := exec.CommandContext(ctx, "powershell.exe", "-NoProfile", "-NonInteractive", "-Command", script)
	cmd.Env = append(os.Environ(), "SOG_TTS_TEXT="+textPath, "SOG_TTS_WAV="+wavPath)
	out, err := cmd.CombinedOutput()
	if err != nil {
		return nil, fmt.Errorf("speech: %w: %s", err, strings.TrimSpace(string(out)))
	}
	return os.ReadFile(wavPath)
}
