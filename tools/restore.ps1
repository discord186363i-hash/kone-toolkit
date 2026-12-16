<#
  kone 툴킷 — 포맷 후 자동 복구 스크립트
  ─────────────────────────────────────
  사용법: 백업 ZIP 을 푼 폴더에서 [복구하기.bat] 를 더블클릭하면 된다.

  하는 일 (이미 된 것은 건너뜀)
   1. 필요한 프로그램 확인 → 없으면 winget 으로 설치 (Git, GitHub CLI, Node.js LTS)
   2. GitHub 저장소에서 최신 코드 내려받기 (실패하면 백업 안의 저장소 사본으로 복구)
   3. 개발용 로더(loader.user.js)를 새 PC 경로에 맞춰 다시 만들기
   4. Claude 대화 기록·메모 복원 (이미 있는 파일은 덮어쓰지 않음)
   5. 학교안심 그림일기 글꼴 설치 (내 계정 전용, 관리자 권한 불필요)
   6. 즐겨찾기 백업(JSON)을 [다운로드] 폴더로 꺼내 두기
   7. 자동 검증(node --check, tests/verify.mjs) 실행
   8. (선택) GitHub 로그인, (선택) Tampermonkey·설치 링크 열기
#>
param(
  [string]$Target = (Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'claude\kone'),
  [string]$ClaudeDir = (Join-Path $env:USERPROFILE '.claude'),
  [string]$Downloads = (Join-Path $env:USERPROFILE 'Downloads'),
  [switch]$NoInstall,   # 프로그램 설치 건너뛰기 (시험용)
  [switch]$NoFont,      # 글꼴 설치 건너뛰기 (시험용)
  [switch]$NoLogin,     # GitHub 로그인 질문 건너뛰기
  [switch]$NoBrowser    # 브라우저 열기 질문 건너뛰기
)

$ErrorActionPreference = 'Stop'
# git 은 정상 진행 메시지도 오류 출력(stderr)으로 내보낸다 → 외부 프로그램 결과는 종료 코드($LASTEXITCODE)로만 판단
$PSNativeCommandUseErrorActionPreference = $false
$RepoUrl   = 'https://github.com/discord186363i-hash/kone-toolkit.git'
$RepoOwner = 'discord186363i-hash'
$RepoName  = 'kone-toolkit'
$RawUrl    = "https://raw.githubusercontent.com/$RepoOwner/$RepoName/main/kone-toolkit.user.js"
$Here      = Split-Path -Parent $MyInvocation.MyCommand.Path
$Backup    = Join-Path $Here '백업'
$script:Report = New-Object System.Collections.Generic.List[string]

function Write-Step([string]$msg) { Write-Host ''; Write-Host "■ $msg" -ForegroundColor Cyan }
function Write-Ok([string]$msg)   { Write-Host "  ✔ $msg" -ForegroundColor Green; $script:Report.Add("✔ $msg") }
function Write-Warn2([string]$msg){ Write-Host "  ! $msg" -ForegroundColor Yellow; $script:Report.Add("! $msg") }
function Write-Info([string]$msg) { Write-Host "    $msg" }

function Update-SessionPath {
  $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
}

function Confirm-Yes([string]$question) {
  $a = Read-Host "  $question [Y/n]"
  return ($a -eq '' -or $a -match '^(y|yes|예|네|ㅇ)$')
}

function Install-IfMissing([string]$cmd, [string]$wingetId, [string]$label) {
  Update-SessionPath
  $found = Get-Command $cmd -ErrorAction SilentlyContinue
  if ($found) { Write-Ok "$label 이미 설치됨"; return $true }
  if ($NoInstall) { Write-Warn2 "$label 없음 (설치 건너뜀)"; return $false }
  Write-Info "$label 설치 중… (Windows 확인 창이 뜨면 [예])"
  & winget install --id $wingetId -e --source winget --accept-package-agreements --accept-source-agreements --silent | Out-Host
  Update-SessionPath
  if (Get-Command $cmd -ErrorAction SilentlyContinue) { Write-Ok "$label 설치 완료"; return $true }
  Write-Warn2 "$label 설치 실패 — 창을 닫고 [복구하기.bat] 를 한 번 더 실행해 보세요."
  return $false
}

Write-Host '=====================================================' -ForegroundColor Cyan
Write-Host '  kone 툴킷 포맷 후 자동 복구' -ForegroundColor Cyan
Write-Host "  설치 위치: $Target"
Write-Host '=====================================================' -ForegroundColor Cyan

# ── 1. 프로그램 ─────────────────────────────────────────
Write-Step '1. 필요한 프로그램 확인'
if (-not $NoInstall -and -not (Get-Command winget -ErrorAction SilentlyContinue)) {
  Write-Warn2 'winget(앱 설치 관리자)이 없어요. Microsoft Store 에서 [앱 설치 관리자]를 설치/업데이트한 뒤 다시 실행해 주세요.'
  Start-Process 'ms-windows-store://pdp/?productid=9NBLGGH4NNS1'
  exit 1
}
$hasGit  = Install-IfMissing 'git'  'Git.Git'           'Git'
$hasGh   = Install-IfMissing 'gh'   'GitHub.cli'        'GitHub CLI'
$hasNode = Install-IfMissing 'node' 'OpenJS.NodeJS.LTS' 'Node.js'
if (-not $hasGit) { Write-Warn2 'Git 이 없으면 코드를 내려받을 수 없어 여기서 멈춥니다.'; exit 1 }

# ── 2. 코드 내려받기 ────────────────────────────────────
Write-Step '2. GitHub 에서 코드 내려받기'
$bundle = Join-Path $Backup 'kone-toolkit.bundle'
if (Test-Path (Join-Path $Target '.git')) {
  & git -C $Target pull --ff-only | Out-Host
  if ($LASTEXITCODE -eq 0) { Write-Ok '이미 있던 폴더를 최신으로 맞춤' } else { Write-Warn2 '최신으로 맞추지 못함 (내 PC 에서 고친 내용이 있을 수 있어요). 그대로 진행합니다.' }
} else {
  if ((Test-Path $Target) -and (Get-ChildItem $Target -Force | Select-Object -First 1)) {
    $old = "$Target-이전-$(Get-Date -Format yyyyMMdd-HHmmss)"
    Move-Item $Target $old
    Write-Warn2 "같은 이름의 폴더가 있어 이름을 바꿔 보관: $old"
  }
  New-Item -ItemType Directory -Force (Split-Path -Parent $Target) | Out-Null
  & git clone $RepoUrl $Target | Out-Host
  if ($LASTEXITCODE -eq 0) {
    Write-Ok "GitHub 에서 내려받음 → $Target"
  } elseif (Test-Path $bundle) {
    Write-Warn2 'GitHub 연결 실패 → 백업 안의 저장소 사본으로 복구합니다.'
    & git clone $bundle $Target | Out-Host
    if ($LASTEXITCODE -ne 0) { Write-Warn2 '백업 사본 복구도 실패했어요.'; exit 1 }
    & git -C $Target remote set-url origin $RepoUrl
    Write-Ok '백업 사본에서 복구 (인터넷이 되면 나중에 git pull 로 최신화)'
  } else { Write-Warn2 '코드를 내려받지 못했어요. 인터넷 연결을 확인해 주세요.'; exit 1 }
}
# 공개 기록에 개인 메일이 남지 않도록 GitHub 숨김 주소 사용 (저장소 전용 설정)
& git -C $Target config user.name $RepoOwner
& git -C $Target config user.email "286557521+$RepoOwner@users.noreply.github.com"
& git -C $Target config core.autocrlf false

# ── 3. 개발용 로더 ──────────────────────────────────────
Write-Step '3. 개발용 로더(loader.user.js) 만들기'
$loaderSrc = Join-Path $Backup 'loader.user.js'
if (-not (Test-Path $loaderSrc)) { $loaderSrc = Join-Path $Target 'loader.example.user.js' }
$fileUrl = 'file:///' + (($Target -replace '\\', '/').TrimEnd('/')) + '/kone-toolkit.user.js'
$loaderText = [IO.File]::ReadAllText($loaderSrc) -replace '(?m)^(//\s*@require\s+).*$', "`${1}$fileUrl"
[IO.File]::WriteAllText((Join-Path $Target 'loader.user.js'), $loaderText, (New-Object Text.UTF8Encoding $false))
Write-Ok "loader.user.js 의 경로를 새 PC 에 맞춤 ($fileUrl)"

# ── 4. Claude 대화 기록 ─────────────────────────────────
Write-Step '4. Claude 대화 기록·메모 복원'
$projBackup = Join-Path $Backup 'claude-projects'
if (Test-Path $projBackup) {
  # Claude 는 프로젝트 폴더 경로의 영문·숫자 외 글자를 '-' 로 바꾼 이름으로 기록을 보관한다
  $newName = ($Target -replace '[^A-Za-z0-9]', '-')
  $dest = Join-Path $ClaudeDir "projects\$newName"
  New-Item -ItemType Directory -Force $dest | Out-Null
  foreach ($dir in Get-ChildItem $projBackup -Directory) {
    # /E 하위 폴더 포함, /XC /XN /XO 이미 있는 파일은 건드리지 않음
    & robocopy $dir.FullName $dest /E /XC /XN /XO /NFL /NDL /NJH /NJS /NP | Out-Null
    if ($LASTEXITCODE -ge 8) { Write-Warn2 "대화 기록 복사 실패 ($($dir.Name))" } else { Write-Ok "대화 기록 복원 → $dest" }
  }
  $LASTEXITCODE = 0
} else { Write-Warn2 '백업에 대화 기록이 없어 건너뜀' }

# ── 5. 글꼴 ─────────────────────────────────────────────
Write-Step '5. 학교안심 그림일기 글꼴 설치'
$fontBackup = Join-Path $Backup 'fonts'
if ($NoFont) { Write-Info '건너뜀 (시험 실행)' }
elseif (Test-Path $fontBackup) {
  $userFonts = Join-Path $env:LOCALAPPDATA 'Microsoft\Windows\Fonts'
  New-Item -ItemType Directory -Force $userFonts | Out-Null
  foreach ($f in Get-ChildItem $fontBackup -File -Include *.otf, *.ttf -Recurse) {
    $sysCopy = Join-Path $env:WINDIR "Fonts\$($f.Name)"
    $userCopy = Join-Path $userFonts $f.Name
    if ((Test-Path $sysCopy) -or (Test-Path $userCopy)) { Write-Ok "$($f.BaseName) 이미 설치됨"; continue }
    Copy-Item $f.FullName $userCopy
    $kind = if ($f.Extension -eq '.otf') { 'OpenType' } else { 'TrueType' }
    New-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows NT\CurrentVersion\Fonts' -Name "$($f.BaseName) ($kind)" -Value $userCopy -PropertyType String -Force | Out-Null
    Write-Ok "$($f.BaseName) 설치 (Chrome 을 껐다 켜면 적용)"
  }
} else { Write-Warn2 '백업에 글꼴이 없어 건너뜀 (툴킷이 웹폰트를 대신 씀)' }

# ── 6. 즐겨찾기 ─────────────────────────────────────────
Write-Step '6. 즐겨찾기 백업 꺼내기'
$favBackup = Join-Path $Backup '즐겨찾기'
$favs = @(if (Test-Path $favBackup) { Get-ChildItem $favBackup -Filter *.json })
if ($favs.Count) {
  New-Item -ItemType Directory -Force $Downloads | Out-Null
  foreach ($j in $favs) { Copy-Item $j.FullName (Join-Path $Downloads $j.Name) -Force }
  Write-Ok "즐겨찾기 파일을 [다운로드] 폴더에 꺼내 둠: $($favs[-1].Name) → 툴킷 [즐겨찾기 라이브러리] → [JSON 가져오기]"
} else { Write-Warn2 '백업에 즐겨찾기 JSON 이 없어요 (포맷 전에 내보내기를 안 했다면 정상)' }

# ── 7. 자동 검증 ────────────────────────────────────────
Write-Step '7. 자동 검증'
if ($hasNode -or (Get-Command node -ErrorAction SilentlyContinue)) {
  Push-Location $Target
  & node --check kone-toolkit.user.js
  $c1 = $LASTEXITCODE
  $ErrorActionPreference = 'Continue'
  $out = & node tests/verify.mjs 2>&1
  $c2 = $LASTEXITCODE
  $ErrorActionPreference = 'Stop'
  Pop-Location
  $sum = ($out | Select-String '결과:' | Select-Object -Last 1)
  if ($c1 -eq 0 -and $c2 -eq 0) { Write-Ok "검증 통과 ($sum)" } else { Write-Warn2 "검증 실패 ($sum) — Claude 에게 '검증이 실패했어' 라고 알려 주세요." }
} else { Write-Warn2 'Node.js 가 없어 검증을 건너뜀' }

# ── 8. 선택: 로그인 · 브라우저 ──────────────────────────
if (-not $NoLogin -and $hasGh) {
  Write-Step '8. GitHub 로그인 (수정한 걸 GitHub 에 올릴 때만 필요)'
  $ErrorActionPreference = 'Continue'
  & gh auth status *> $null
  if ($LASTEXITCODE -eq 0) { Write-Ok 'GitHub 이미 로그인됨' }
  elseif (Confirm-Yes '지금 로그인할까요? 브라우저가 열리면 화면의 코드를 입력하고 [Authorize] 를 누르세요') {
    & gh auth login --hostname github.com --git-protocol https --web
    if ($LASTEXITCODE -eq 0) { & gh auth setup-git; Write-Ok 'GitHub 로그인 완료' } else { Write-Warn2 '로그인하지 않음 (나중에 Claude 에게 부탁해도 돼요)' }
  } else { Write-Info '건너뜀' }
}
if (-not $NoBrowser) {
  Write-Step '9. Tampermonkey · 툴킷 설치'
  if (Confirm-Yes 'Tampermonkey 설치 페이지와 툴킷 설치 링크를 Chrome 으로 열까요?') {
    Start-Process 'https://chromewebstore.google.com/detail/dhdgffkkebhmkfjojejmpbldmpobfkfo'
    Start-Sleep -Seconds 2
    Start-Process $RawUrl
    Write-Ok '설치 페이지를 열었어요 (Tampermonkey 먼저 설치 → 두 번째 탭에서 [설치])'
  }
}

Write-Host ''
Write-Host '=====================================================' -ForegroundColor Cyan
Write-Host '  복구 결과' -ForegroundColor Cyan
$script:Report | ForEach-Object { Write-Host "  $_" }
Write-Host ''
Write-Host "  코드 폴더: $Target"
Write-Host '  다음: Claude 앱에서 위 폴더를 열고 "포맷 후 복구했어, 이어서 작업하자" 라고 말하면 됩니다.'
Write-Host '=====================================================' -ForegroundColor Cyan
