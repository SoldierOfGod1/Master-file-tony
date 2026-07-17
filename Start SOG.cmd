@echo off
REM Start SOG.cmd  — one-click entry that launches start-sog.ps1
REM
REM Pinning this file to the taskbar / desktop gives the operator a
REM single button to bring up the entire local stack (backend + Vite +
REM browser). The PowerShell call uses -ExecutionPolicy Bypass so the
REM script runs even on a fresh machine where the global PS policy
REM hasn't been relaxed.
setlocal
set "ROOT=%~dp0"
title Soldier of God - Launcher
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%ROOT%start-sog.ps1"
endlocal
