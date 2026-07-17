package chat

import (
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func quietLogger() *slog.Logger {
	return slog.New(slog.NewTextHandler(io.Discard, nil))
}

func TestExpandHome(t *testing.T) {
	home, err := os.UserHomeDir()
	if err != nil {
		t.Skipf("no home dir: %v", err)
	}

	tests := []struct {
		name string
		in   string
		want string
	}{
		{"bare tilde", "~", home},
		{"tilde slash", "~/projects/frontend", filepath.Join(home, "projects", "frontend")},
		{"tilde backslash", `~\projects\frontend`, filepath.Join(home, "projects", "frontend")},
		{"no tilde absolute", filepath.FromSlash("/tmp/x"), filepath.FromSlash("/tmp/x")},
		{"empty", "", ""},
		{"tilde mid-string untouched", "/opt/~/x", "/opt/~/x"},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			if got := expandHome(tc.in); got != tc.want {
				t.Errorf("expandHome(%q) = %q, want %q", tc.in, got, tc.want)
			}
		})
	}
}

func TestSanitizeRunDir(t *testing.T) {
	log := quietLogger()

	t.Run("existing dir passes through", func(t *testing.T) {
		dir := t.TempDir()
		if got := sanitizeRunDir(log, dir); got != dir {
			t.Errorf("sanitizeRunDir(%q) = %q, want passthrough", dir, got)
		}
	})

	t.Run("missing dir falls back to an existing dir", func(t *testing.T) {
		missing := filepath.Join(t.TempDir(), "does", "not", "exist")
		got := sanitizeRunDir(log, missing)
		if got == missing {
			t.Fatalf("expected fallback, got the missing path %q", got)
		}
		if stat, err := os.Stat(got); err != nil || !stat.IsDir() {
			t.Errorf("fallback %q is not an existing directory (err=%v)", got, err)
		}
	})

	t.Run("empty dir falls back to an existing dir", func(t *testing.T) {
		got := sanitizeRunDir(log, "")
		if stat, err := os.Stat(got); err != nil || !stat.IsDir() {
			t.Errorf("fallback %q is not an existing directory (err=%v)", got, err)
		}
	})

	t.Run("tilde path to missing dir does not reach chdir verbatim", func(t *testing.T) {
		// Regression: a literal "~/projects/frontend" must never be returned
		// as-is — Go's exec won't expand it and chdir would fail with the
		// exact 500 this fix addresses.
		got := sanitizeRunDir(log, "~/projects/frontend")
		if strings.HasPrefix(got, "~") {
			t.Errorf("sanitizeRunDir returned unexpanded tilde path %q", got)
		}
		if stat, err := os.Stat(got); err != nil || !stat.IsDir() {
			t.Errorf("result %q is not an existing directory (err=%v)", got, err)
		}
	})
}

func TestRepoRootOrCwd(t *testing.T) {
	got := repoRootOrCwd()
	if stat, err := os.Stat(got); err != nil || !stat.IsDir() {
		t.Errorf("repoRootOrCwd() = %q, not an existing directory (err=%v)", got, err)
	}
}
