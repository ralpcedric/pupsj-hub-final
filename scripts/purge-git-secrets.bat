@echo off
echo ========================================================
echo   PUPSJ HUB - Git Secrets Cleaner
echo ========================================================
echo This script will purge all historical commits containing .env
echo Warning: This will rewrite Git commit hashes.
echo.
set /p confirm="Are you sure you want to proceed? (Y/N): "
if /i not "%confirm%"=="Y" (
    echo Operation cancelled.
    exit /b 0
)

echo.
echo Running git-filter-repo to purge .env from all branches...
where git-filter-repo >nul 2>nul
if %errorlevel% neq 0 (
    echo git-filter-repo not found. Using git filter-branch fallback...
    git filter-branch --force --index-filter "git rm --cached --ignore-unmatch .env" --prune-empty --tag-name-filter cat -- --all
) else (
    git-filter-repo --path .env --invert-paths --force
)

echo.
echo ========================================================
echo Purge complete! Remember:
echo 1. Rotate any credentials that were previously in .env
echo 2. If pushing to GitHub, you will need to push with --force
echo ========================================================
