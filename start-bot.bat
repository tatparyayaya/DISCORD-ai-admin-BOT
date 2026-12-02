@echo off
setlocal EnableDelayedExpansion
title AI Discord Administrator Bot

cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
    if exist "C:\Program Files\nodejs\node.exe" (
        set "PATH=C:\Program Files\nodejs;%PATH%"
    ) else (
        echo [ERROR] Node.js was not found. Please install Node.js 20+ from https://nodejs.org/
        pause
        exit /b 1
    )
)

if not exist ".env" (
    echo [ERROR] .env file not found! Copy .env.example to .env and configure DISCORD_BOT_TOKEN, GEMINI_API_KEY, and OWNER_ID.
    pause
    exit /b 1
)

findstr /C:"OWNER_ID=replace_with_your_discord_user_id" ".env" >nul 2>nul
if not errorlevel 1 (
    echo.
    echo [SETUP] OWNER_ID is not configured yet in .env.
    echo How to get it: Discord -^> User Settings -^> Advanced -^> Developer Mode ON
    echo Then right-click your profile and click "Copy User ID".
    echo.
    set /p USER_OWNER_ID=Paste your Discord User ID ^(17-20 digits^) and press Enter: 
    if "!USER_OWNER_ID!"=="" (
        echo [ERROR] No User ID entered.
        pause
        exit /b 1
    )
    powershell -NoProfile -Command "$id = '!USER_OWNER_ID!'.Trim(); if ($id -notmatch '^\d{17,20}$') { Write-Host '[ERROR] Invalid Discord User ID format (must be 17-20 digits).'; exit 1 }; (Get-Content '.env') -replace 'OWNER_ID=replace_with_your_discord_user_id', ('OWNER_ID=' + $id) | Set-Content '.env'"
    if errorlevel 1 (
        pause
        exit /b 1
    )
    echo Saved OWNER_ID to .env!
    echo.
)

if not exist "node_modules" (
    echo Installing dependencies...
    call npm.cmd install
    if errorlevel 1 (
        echo [ERROR] Failed to install dependencies.
        pause
        exit /b 1
    )
)

echo Starting AI Discord Administrator Bot...
node src/index.js

echo.
echo Bot stopped with exit code %ERRORLEVEL%.
pause
