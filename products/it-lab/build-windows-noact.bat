@echo off
chcp 65001 >nul
setlocal
rem ================================================================
rem  IT Lab — сборка для Windows БЕЗ АКТИВАЦИИ (демо / проверка / свой ПК)
rem  Двойной щелчок по этому файлу. Нужен интернет для установки инструментов.
rem  Результат: products\it-lab\builds\windows\Itlab-Setup-1.0.0-noact.exe
rem  ВНИМАНИЕ: такую сборку можно свободно копировать — не раздавайте её как продажную.
rem ================================================================
cd /d "%~dp0..\.."
echo.
echo === IT Lab: сборка без активации ===
echo.

set "PY="
py -3.12 --version >nul 2>nul && set "PY=py -3.12"
if not defined PY python --version >nul 2>nul && set "PY=python"
if not defined PY (
  echo Python не найден. Ставлю Python 3.12...
  winget install -e --id Python.Python.3.12 --accept-source-agreements --accept-package-agreements
  echo.
  echo Python установлен. Закройте это окно и запустите файл ещё раз.
  pause
  exit /b 1
)
echo Python: & %PY% --version

echo.
echo [1/3] Ставлю библиотеки сборки (pywebview, pythonnet, PyInstaller)...
%PY% -m pip install --upgrade pip >nul
%PY% -m pip install cryptography pywebview pythonnet pyinstaller Pillow
if errorlevel 1 goto fail
%PY% -m pip install -e product-core
if errorlevel 1 goto fail

echo.
echo [2/3] Проверяю Inno Setup (установщик)...
if exist "%ProgramFiles(x86)%\Inno Setup 6\ISCC.exe" goto haveiss
if exist "%ProgramFiles%\Inno Setup 6\ISCC.exe" goto haveiss
if exist "%LocalAppData%\Programs\Inno Setup 6\ISCC.exe" goto haveiss
echo Ставлю Inno Setup 6...
winget install -e --id JRSoftware.InnoSetup --accept-source-agreements --accept-package-agreements
:haveiss

echo.
echo [3/3] Собираю IT Lab...
cd product-core
%PY% -m build ..\products\it-lab --windows --no-activation --clean
if errorlevel 1 goto fail

echo.
echo ГОТОВО. Открываю папку со сборкой.
explorer "..\products\it-lab\builds\windows"
pause
exit /b 0

:fail
echo.
echo СБОРКА НЕ УДАЛАСЬ — пришлите текст из этого окна.
pause
exit /b 1
