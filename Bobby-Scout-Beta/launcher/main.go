// Bobby Scout's private local beta bootstrap. Windows x64 artifact builds with
// only Go stdlib. No bundled Python, wheels, game assets, or installer shell.
package main

import (
	"archive/zip"
	"bufio"
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"sync/atomic"
	"time"
)

const (
	uvVersion   = "0.13.17"
	uvURL       = "https://github.com/astral-sh/uv/releases/download/" + uvVersion + "/uv-x86_64-pc-windows-msvc.zip"
	uvSHA       = "36f0b1614657755db8782842a627bc56f293a6275cfc5d14fa2d62b215646a55"
	pyVersion   = "3.12"
	maxZipBytes = 24 << 20
	maxExeBytes = 64 << 20
)

var (
	// Filled from the release's exact project file using -ldflags.
	requirementsSHA string
	serverLine      = regexp.MustCompile(`^Bobby Scout · http://127\.0\.0\.1:([0-9]{1,5})/$`)
	pinLine         = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_.-]*==[0-9][A-Za-z0-9.+!-]*(; platform_system == "Windows")?$`)
)

func digest(data []byte) string {
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

func serverURL(line string) (string, bool) {
	m := serverLine.FindStringSubmatch(line)
	if m == nil {
		return "", false
	}
	port, err := strconv.ParseUint(m[1], 10, 16)
	if err != nil || port == 0 {
		return "", false
	}
	return fmt.Sprintf("http://127.0.0.1:%d/", port), true
}

func readPins(path string) ([]byte, error) {
	b, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	if len(b) > 16_384 || requirementsSHA == "" || digest(b) != requirementsSHA {
		return nil, errors.New("requirements-beta.txt does not match this launcher; re-extract the complete release ZIP")
	}
	n := 0
	for _, line := range strings.Split(string(b), "\n") {
		line = strings.TrimSpace(line)
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		if !pinLine.MatchString(line) {
			return nil, errors.New("unexpected requirements format")
		}
		n++
	}
	if n == 0 {
		return nil, errors.New("empty requirements file")
	}
	return b, nil
}

func cleanEnv(root, cache string) []string {
	env := make([]string, 0, len(os.Environ())+12)
	for _, entry := range os.Environ() {
		key, _, _ := strings.Cut(entry, "=")
		up := strings.ToUpper(key)
		if strings.HasPrefix(up, "UV_") || strings.HasPrefix(up, "PYTHON") ||
			strings.HasPrefix(up, "PIP_") || up == "VIRTUAL_ENV" ||
			strings.HasPrefix(up, "BOBBY_LIBRARY_") || up == "BOBBY_PICKER_EXE" {
			continue
		}
		env = append(env, entry)
	}
	return append(env,
		"UV_NO_MODIFY_PATH=1", "UV_NO_CONFIG=1", "UV_PYTHON_INSTALL_REGISTRY=0",
		"UV_PYTHON_INSTALL_BIN=0",
		"UV_PYTHON_INSTALL_DIR="+filepath.Join(cache, "python"),
		"UV_CACHE_DIR="+filepath.Join(cache, "downloads"),
		"UV_NO_PROGRESS=1", "UV_LINK_MODE=copy", "PYTHONPATH="+filepath.Join(root, "src"),
		"PYTHONNOUSERSITE=1", "PYTHONDONTWRITEBYTECODE=1", "PYTHONUTF8=1")
}

func runProcess(program, root string, env []string, argv ...string) error {
	cmd := exec.Command(program, argv...)
	cmd.Env, cmd.Dir = env, root
	cmd.Stdout, cmd.Stderr = os.Stdout, os.Stderr
	return cmd.Run()
}

func fileOK(path string) bool {
	fi, err := os.Stat(path)
	return err == nil && fi.Mode().IsRegular()
}

func httpsURL(req *http.Request) bool {
	host := req.URL.Hostname()
	return req.URL.Scheme == "https" && req.URL.User == nil &&
		(host == "github.com" || host == "release-assets.githubusercontent.com" || host == "objects.githubusercontent.com")
}

func uvMember(raw []byte) ([]byte, error) {
	if digest(raw) != uvSHA {
		return nil, errors.New("uv archive failed its published SHA-256 check")
	}
	z, err := zip.NewReader(bytes.NewReader(raw), int64(len(raw)))
	if err != nil {
		return nil, err
	}
	var target *zip.File
	for _, f := range z.File {
		// Read only this member. No archive-supplied path is used for writes.
		if f.Name != "uv.exe" && f.Name != "uv-x86_64-pc-windows-msvc/uv.exe" {
			continue
		}
		if target != nil || f.Mode().Type() != 0 || f.UncompressedSize64 > maxExeBytes {
			return nil, errors.New("uv archive has an unexpected executable")
		}
		target = f
	}
	if target == nil {
		return nil, errors.New("uv archive did not contain the expected executable")
	}
	r, err := target.Open()
	if err != nil {
		return nil, err
	}
	defer r.Close()
	b, err := io.ReadAll(io.LimitReader(r, maxExeBytes+1))
	if err != nil || len(b) > maxExeBytes || len(b) < 2 || string(b[:2]) != "MZ" {
		return nil, errors.New("uv archive executable failed validation")
	}
	return b, nil
}

func getUV(path string) error {
	client := &http.Client{
		Timeout: 120 * time.Second,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) > 4 || !httpsURL(req) {
				return errors.New("unexpected download redirect")
			}
			return nil
		},
	}
	resp, err := client.Get(uvURL)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 || resp.ContentLength > maxZipBytes {
		return fmt.Errorf("uv download: unexpected response (%s)", resp.Status)
	}
	raw, err := io.ReadAll(io.LimitReader(resp.Body, maxZipBytes+1))
	if err != nil {
		return err
	}
	if len(raw) > maxZipBytes {
		return errors.New("uv download was too large")
	}
	bin, err := uvMember(raw)
	if err != nil {
		return err
	}
	return os.WriteFile(path, bin, 0600)
}

func uvCommands(python, venv, pinsPath string) [][]string {
	// --managed-python and UV_PYTHON_PREFERENCE are mutually exclusive even
	// when both select managed Python. cleanEnv drops every inherited UV_*.
	return [][]string{
		{"python", "install", pyVersion, "--no-bin"},
		{"venv", "--python", pyVersion, "--managed-python", "--no-python-downloads", "--clear", venv},
		{"pip", "install", "--python", python, "--no-deps", "--only-binary", ":all:", "--default-index", "https://pypi.org/simple", "-r", pinsPath},
		{"pip", "check", "--python", python},
	}
}

func setup(root, cache string, pins []byte, env []string, input io.Reader) (string, error) {
	return setupWithDownload(root, cache, pins, env, input, getUV)
}

func setupWithDownload(root, cache string, pins []byte, env []string, input io.Reader, download func(string) error) (string, error) {
	key := digest([]byte("bobby-bootstrap-v1\n" + uvVersion + "\n" + pyVersion + "\n" + digest(pins)))
	base := filepath.Join(cache, key[:24])
	marker := filepath.Join(base, "installed.sha256")
	python := filepath.Join(base, "venv", "Scripts", "python.exe")
	isReady := func() bool {
		b, err := os.ReadFile(marker)
		return err == nil && string(b) == key+"\n" && fileOK(python)
	}
	if isReady() {
		return python, nil
	}

	fmt.Println("One-time setup: download Astral uv, managed 64-bit Python 3.12, and pinned parser packages from GitHub/PyPI.")
	fmt.Println("No administrator access, PATH change, demo upload, or billing. Subsequent runs use the local environment.")
	fmt.Println("Install folder:", cache)
	fmt.Print("Type Y and press Enter to download and install: ")
	response, err := bufio.NewReader(input).ReadString('\n')
	if err != nil || strings.ToUpper(strings.TrimSpace(response)) != "Y" {
		return "", errors.New("setup cancelled; no downloads started")
	}
	if err := os.MkdirAll(base, 0700); err != nil {
		return "", err
	}
	lock := filepath.Join(cache, "setup.lock")
	if err := os.Mkdir(lock, 0700); err != nil {
		return "", fmt.Errorf("another setup may be using %s; close it and retry. For a crashed setup, remove only %s: %w", cache, lock, err)
	}
	defer os.Remove(lock)
	if isReady() {
		return python, nil
	}

	tmp, err := os.MkdirTemp(base, "bootstrap-")
	if err != nil {
		return "", err
	}
	defer os.RemoveAll(tmp) // Newly created scratch directory, never the library.
	uv := filepath.Join(tmp, "uv.exe")
	fmt.Println("Downloading and SHA-256-checking Astral uv", uvVersion)
	if err := download(uv); err != nil {
		return "", err
	}
	pinsPath := filepath.Join(tmp, "requirements-beta.txt")
	if err := os.WriteFile(pinsPath, pins, 0600); err != nil {
		return "", err
	}
	venv := filepath.Join(base, "venv")
	for _, argv := range uvCommands(python, venv, pinsPath) {
		if err := runProcess(uv, root, env, argv...); err != nil {
			return "", fmt.Errorf("setup failed at uv %s: %w", strings.Join(argv[:2], " "), err)
		}
	}
	if err := runProcess(python, root, env, "-P", "-c", "import struct, sys; assert sys.version_info[:2] == (3, 12) and struct.calcsize('P') == 8; import demoparser2, zstandard; import bobby.scout_server"); err != nil {
		return "", fmt.Errorf("Python environment verification failed: %w", err)
	}
	if err := os.WriteFile(marker+".tmp", []byte(key+"\n"), 0600); err != nil {
		return "", err
	}
	if err := os.Rename(marker+".tmp", marker); err != nil {
		return "", err
	}
	return python, nil
}

func healthy(addr string) bool {
	// A loopback-only URL was validated above; never forward it to a proxy,
	// and never follow redirects supplied by a local service.
	t := &http.Transport{DialContext: (&net.Dialer{Timeout: 500 * time.Millisecond}).DialContext}
	defer t.CloseIdleConnections()
	c := &http.Client{
		Transport: t, Timeout: 900 * time.Millisecond,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
	r, err := c.Get(addr + "api/health")
	if err != nil {
		return false
	}
	defer r.Body.Close()
	if r.StatusCode != http.StatusOK {
		return false
	}
	var payload struct {
		OK  bool
		API string
	}
	return json.NewDecoder(io.LimitReader(r.Body, 16384)).Decode(&payload) == nil && payload.OK && payload.API == "bobby-scout"
}

func serve(root, python, token string, env []string) error {
	args := []string{"-P", "-m", "bobby.scout_server", "--port", "0", "--web-dir", filepath.Join(root, "web")}
	overlay := filepath.Join(root, "de_dust2.callouts.json")
	if fileOK(overlay) {
		fmt.Println("Using the user-provided local callout overlay:", overlay)
		args = append(args, "--callouts", overlay)
	}
	cmd := exec.Command(python, args...)
	cmd.Dir, cmd.Env, cmd.Stderr = root, env, os.Stderr
	return serveChild(cmd, token, 30*time.Second, healthy, openBrowser, os.Stdout)
}

// The deadline protects only the wait for the child's verified loopback
// readiness. Once ready, Bobby remains up until its server process exits.
func serveChild(cmd *exec.Cmd, token string, startupLimit time.Duration, probe func(string) bool,
	launch func(string) error, out io.Writer) error {
	const (
		waiting uint32 = iota
		ready
		timedOut
		exitedWithoutReadiness
	)
	var phase atomic.Uint32
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return fmt.Errorf("could not open Bobby's local server output: %w", err)
	}
	if err := cmd.Start(); err != nil {
		_ = stdout.Close()
		return fmt.Errorf("could not start Bobby's local server: %w", err)
	}
	stopChild := func() {
		_ = cmd.Process.Kill()
		_ = stdout.Close()
	}
	startupTimer := time.AfterFunc(startupLimit, func() {
		if phase.CompareAndSwap(waiting, timedOut) {
			stopChild()
		}
	})
	defer startupTimer.Stop()

	var readinessErr error
	lines := bufio.NewScanner(stdout)
	lines.Buffer(make([]byte, 1024), 1024*1024)
	for lines.Scan() {
		line := lines.Text()
		fmt.Fprintln(out, line)
		if addr, valid := serverURL(line); valid && phase.Load() == waiting {
			for attempt := 0; attempt < 15 && phase.Load() == waiting; attempt++ {
				if probe(addr) {
					if !phase.CompareAndSwap(waiting, ready) {
						break
					}
					startupTimer.Stop()
					if err := launch(browserSessionURL(addr, token)); err != nil {
						fmt.Fprintln(out, "Open this address for manual file upload:", addr)
						fmt.Fprintln(out, "Restart Bobby to open the remembered-folder session in your browser.")
					}
					break
				}
				time.Sleep(100 * time.Millisecond)
			}
			if phase.Load() != ready {
				readinessErr = errors.New("Bobby's local server did not pass its readiness check")
				break
			}
		}
	}
	if readinessErr == nil && lines.Err() != nil {
		readinessErr = fmt.Errorf("could not read Bobby's local server output: %w", lines.Err())
	}
	if readinessErr != nil {
		stopChild()
	}
	exitErr := cmd.Wait() // Reap once for success, error, and timeout.
	if phase.CompareAndSwap(waiting, exitedWithoutReadiness) {
		startupTimer.Stop()
	}
	if phase.Load() == timedOut {
		return fmt.Errorf("Bobby's local server was not ready after %s and was stopped; reopen Bobby to retry", startupLimit)
	}
	if readinessErr != nil {
		if exitErr != nil {
			return fmt.Errorf("%v: %w", readinessErr, exitErr)
		}
		return readinessErr
	}
	if phase.Load() != ready {
		if exitErr != nil {
			return fmt.Errorf("Bobby's local server exited before it was ready: %w", exitErr)
		}
		return errors.New("Bobby's local server closed before it was ready; reopen Bobby to retry")
	}
	return exitErr
}

func start() error {
	if runtime.GOOS != "windows" || runtime.GOARCH != "amd64" {
		return errors.New("this launcher is intended for Windows x64")
	}
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	root := filepath.Dir(exe)
	if !fileOK(filepath.Join(root, "src", "bobby", "scout_server.py")) || !fileOK(filepath.Join(root, "web", "index.html")) {
		return errors.New("extract the entire ZIP first, then open Start Bobby Scout.exe next to src/ and web/")
	}
	pins, err := readPins(filepath.Join(root, "requirements-beta.txt"))
	if err != nil {
		return err
	}
	local, err := os.UserCacheDir()
	if err != nil {
		return errors.New("Windows Local AppData folder not available")
	}
	cache := filepath.Join(local, "BobbyScout", "runtime")
	env := cleanEnv(root, cache)
	python, err := setup(root, cache, pins, env, os.Stdin)
	if err != nil {
		return err
	}
	token, folderEnv, err := newFolderSession(exe, local)
	if err != nil {
		return err
	}
	return serve(root, python, token, append(env, folderEnv...))
}

func main() {
	if len(os.Args) > 1 {
		if len(os.Args) != 2 || (os.Args[1] != pickerCommand && os.Args[1] != "--pick-folder") {
			fmt.Fprintln(os.Stderr, "Bobby Scout: unknown launcher arguments")
			os.Exit(2)
		}
		path, selected, err := pickFolder()
		if err == nil {
			err = writePickerReply(os.Stdout, path, selected)
		}
		if err != nil {
			fmt.Fprintln(os.Stderr, "Bobby Scout:", err)
			os.Exit(1)
		}
		return
	}
	if err := start(); err != nil {
		fmt.Fprintln(os.Stderr, "Bobby Scout:", err)
		fmt.Print("Press Enter to close.")
		_, _ = bufio.NewReader(os.Stdin).ReadString('\n')
		os.Exit(1)
	}
}
