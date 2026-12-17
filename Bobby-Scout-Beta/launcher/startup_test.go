package main

import (
	"bytes"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"strings"
	"testing"
	"time"
)

const auditHelperMode = "BOBBY_STARTUP_HELPER_MODE"
const auditAddress = "http://127.0.0.1:32119/"
const auditToken = "fictional-startup-token"

func TestStartupHelperProcess(t *testing.T) {
	switch os.Getenv(auditHelperMode) {
	case "clean":
		return
	case "nonzero":
		os.Exit(7)
	case "nonzero-after-banner":
		fmt.Println("Bobby Scout · " + auditAddress)
		os.Exit(7)
	case "quiet":
		time.Sleep(15 * time.Second)
	case "closed-output":
		_ = os.Stdout.Close()
		time.Sleep(15 * time.Second)
	case "pending-health":
		fmt.Println("Bobby Scout · " + auditAddress)
		time.Sleep(15 * time.Second)
	case "ready":
		fmt.Println("Bobby Scout · " + auditAddress)
		// Deliberately outlive the test's pre-start deadline.
		time.Sleep(1800 * time.Millisecond)
	}
}

func startupHelper(t *testing.T, mode string) *exec.Cmd {
	t.Helper()
	file, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	cmd := exec.Command(file, "-test.run=^TestStartupHelperProcess$")
	cmd.Env = append(os.Environ(), auditHelperMode+"="+mode)
	return cmd
}

func TestServerExitBeforeReadinessIsAlwaysAnError(t *testing.T) {
	for _, mode := range []string{"clean", "nonzero"} {
		t.Run(mode, func(t *testing.T) {
			cmd := startupHelper(t, mode)
			var out bytes.Buffer
			probe := func(string) bool { t.Error("Unexpected readiness probe"); return false }
			open := func(string) error { t.Error("Opened browser before readiness"); return nil }
			err := serveChild(cmd, auditToken, 3*time.Second, probe, open, &out)
			if err == nil || !strings.Contains(err.Error(), "before it was ready") || cmd.ProcessState == nil {
				t.Fatalf("Expected an explicit startup failure and reaped child; err=%v state=%v", err, cmd.ProcessState)
			}
			if mode == "nonzero" {
				var exitErr *exec.ExitError
				if !errors.As(err, &exitErr) || exitErr.ExitCode() != 7 {
					t.Fatalf("Lost underlying process failure: %v", err)
				}
			}
		})
	}
}

func TestServerNonzeroAfterBannerButBeforeHealthyPreservesExit(t *testing.T) {
	cmd := startupHelper(t, "nonzero-after-banner")
	var out bytes.Buffer
	probe := func(string) bool { return false }
	open := func(string) error { t.Error("Opened browser without a healthy server"); return nil }
	err := serveChild(cmd, auditToken, 5*time.Second, probe, open, &out)
	var exitErr *exec.ExitError
	if err == nil || !strings.Contains(err.Error(), "readiness check") ||
		!errors.As(err, &exitErr) || exitErr.ExitCode() != 7 || cmd.ProcessState == nil {
		t.Fatalf("Child failure after its banner was lost: %v", err)
	}
}

func TestServerTimeoutReapsQuietClosedPipeAndUnhealthyChildren(t *testing.T) {
	for _, mode := range []string{"quiet", "closed-output", "pending-health"} {
		t.Run(mode, func(t *testing.T) {
			cmd := startupHelper(t, mode)
			var out bytes.Buffer
			probe := func(string) bool { return false }
			open := func(string) error { t.Error("Opened browser before readiness"); return nil }
			start := time.Now()
			err := serveChild(cmd, auditToken, 300*time.Millisecond, probe, open, &out)
			if err == nil || !strings.Contains(err.Error(), "was not ready after") || cmd.ProcessState == nil {
				t.Fatalf("Expected timeout and reaped child: err=%v state=%v", err, cmd.ProcessState)
			}
			if time.Since(start) >= 6*time.Second {
				t.Fatal("Pre-readiness deadline did not stop the server promptly")
			}
		})
	}
}

func TestHealthyServerOutlivesStartupDeadlineAndTokenStaysPrivate(t *testing.T) {
	cmd := startupHelper(t, "ready")
	var out bytes.Buffer
	probes, openings := 0, 0
	probe := func(a string) bool { probes++; return a == auditAddress }
	open := func(a string) error {
		openings++
		if a != auditAddress+"#bobby_token="+auditToken {
			t.Errorf("Unexpected local browser address %q", a)
		}
		return errors.New("simulated browser failure")
	}
	err := serveChild(cmd, auditToken, 1400*time.Millisecond, probe, open, &out)
	if err != nil || probes != 1 || openings != 1 || cmd.ProcessState == nil || !cmd.ProcessState.Success() {
		t.Fatalf("A ready server must exit normally after its old deadline; err=%v probes=%v opened=%v",
			err, probes, openings)
	}
	if strings.Contains(out.String(), auditToken) || !strings.Contains(out.String(), "manual file upload: "+auditAddress) {
		t.Fatal("Manual file-upload fallback did not preserve the private token")
	}
}
