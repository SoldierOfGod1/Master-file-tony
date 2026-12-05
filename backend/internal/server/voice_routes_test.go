package server

import (
	"context"
	"net/http"
	"net/http/httptest"
	"runtime"
	"strings"
	"testing"
)

func TestVoiceSpeakRejectsEmpty(t *testing.T) {
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/api/v1/voice/speak", nil)
	(&API{}).handleVoiceSpeak(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("status %d, want 400", rec.Code)
	}
}

func TestVoiceSpeakRejectsLongText(t *testing.T) {
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/api/v1/voice/speak?text="+strings.Repeat("a", voiceTextLimit+1), nil)
	(&API{}).handleVoiceSpeak(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("status %d, want 400", rec.Code)
	}
}

func TestSynthesizeWAV(t *testing.T) {
	if runtime.GOOS != "windows" {
		t.Skip("Windows speech API")
	}
	wav, err := synthesizeWAV(context.Background(), "Soldier of God online.")
	if err != nil {
		t.Fatal(err)
	}
	if len(wav) < 44 || string(wav[:4]) != "RIFF" {
		t.Fatalf("not a wav, %d bytes", len(wav))
	}
}
