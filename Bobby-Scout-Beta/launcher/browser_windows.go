//go:build windows

package main

import (
	"errors"
	"syscall"
	"unsafe"
)

func openBrowser(addr string) error {
	target, err := syscall.UTF16PtrFromString(addr)
	if err != nil {
		return err
	}
	action, _ := syscall.UTF16PtrFromString("open")
	shell := syscall.NewLazyDLL("shell32.dll").NewProc("ShellExecuteW")
	ret, _, _ := shell.Call(0, uintptr(unsafe.Pointer(action)), uintptr(unsafe.Pointer(target)), 0, 0, 1)
	if ret <= 32 {
		return errors.New("Windows could not open the default browser")
	}
	return nil
}
