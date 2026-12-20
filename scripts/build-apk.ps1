$ErrorActionPreference = "Stop"
if (-not $env:JAVA_HOME -and (Test-Path "C:\Program Files\Android\Android Studio\jbr")) {
  $env:JAVA_HOME = "C:\Program Files\Android\Android Studio\jbr"
  $env:PATH = "$env:JAVA_HOME\bin;$env:PATH"
}
if (-not $env:ANDROID_HOME -and (Test-Path "$env:LOCALAPPDATA\Android\Sdk")) {
  $env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
}
npm.cmd run build
npx.cmd cap copy android
Push-Location android
.\gradlew.bat assembleRelease
Pop-Location
Copy-Item "android\app\build\outputs\apk\release\app-release.apk" "MyGeoCenter.apk" -Force
Write-Host "Signed Release APK ready: $(Resolve-Path MyGeoCenter.apk)"
