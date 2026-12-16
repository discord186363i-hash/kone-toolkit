<#
  kone 툴킷 — 포맷 전 백업 ZIP 만들기
  ─────────────────────────────────────
  실행: 프로젝트 폴더에서  powershell -ExecutionPolicy Bypass -File tools\make-format-backup.ps1
  결과: [문서] 폴더에 kone-포맷백업-날짜.zip  → USB·구글 드라이브 등 PC 밖으로 옮겨 두면 된다.

  ZIP 안에 들어가는 것
   복구하기.bat / restore.ps1 / 포맷-복구-안내.txt   ← 포맷 후 더블클릭 한 번으로 복구
   백업\kone-toolkit.bundle   GitHub 저장소 전체 사본 (GitHub 에 못 들어갈 때 대비)
   백업\loader.user.js         내 PC 전용 개발 로더
   백업\claude-projects\...    Claude 대화 기록·메모 (이 프로젝트 것만, 로그인 정보는 제외)
   백업\fonts\                 학교안심 그림일기 글꼴
   백업\즐겨찾기\              [다운로드] 폴더의 최신 즐겨찾기 내보내기 JSON
#>
param(
  [string]$Out = (Join-Path ([Environment]::GetFolderPath('MyDocuments')) "kone-포맷백업-$(Get-Date -Format yyyyMMdd).zip"),
  [string]$ClaudeDir = (Join-Path $env:USERPROFILE '.claude'),
  [string]$Downloads = (Join-Path $env:USERPROFILE 'Downloads')
)
$ErrorActionPreference = 'Stop'
$env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
$Root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$Tools = Join-Path $Root 'tools'

function Write-Ok([string]$m)   { Write-Host "  ✔ $m" -ForegroundColor Green }
function Write-Warn2([string]$m){ Write-Host "  ! $m" -ForegroundColor Yellow }

Write-Host "■ 포맷 백업 만들기 ($Root)" -ForegroundColor Cyan

# GitHub 에 안 올린 변경이 있으면 알려 준다 (백업 안의 bundle 에는 커밋된 것만 들어감)
$dirty = & git -C $Root status --porcelain
& git -C $Root fetch -q origin 2>$null
$ahead = & git -C $Root rev-list --count '@{u}..HEAD' 2>$null
if ($dirty) { Write-Warn2 '커밋하지 않은 수정이 있어요 → 그 파일들은 백업\작업중\ 에 따로 담습니다.' }
if ($ahead -and [int]$ahead -gt 0) { Write-Warn2 "GitHub 에 아직 안 올린 커밋 $ahead 개 → bundle 에는 포함됩니다." }

$stage = Join-Path $env:TEMP "kone-backup-$(Get-Random)"
$bk = Join-Path $stage '백업'
New-Item -ItemType Directory -Force $bk | Out-Null
try {
  # 1) 복구 도구 (bat 은 PowerShell 을 부르는 역할만)
  Copy-Item (Join-Path $Tools 'restore.ps1') $stage
  Copy-Item (Join-Path $Tools '복구하기.bat') $stage
  Copy-Item (Join-Path $Tools '포맷-복구-안내.txt') $stage
  Write-Ok '복구 도구 (복구하기.bat, restore.ps1, 안내문)'

  # 2) 저장소 전체 사본
  & git -C $Root bundle create (Join-Path $bk 'kone-toolkit.bundle') --all 2>$null
  if ($LASTEXITCODE -ne 0) { throw 'git bundle 실패' }
  Write-Ok '저장소 사본 (kone-toolkit.bundle)'
  if ($dirty) {
    $wip = Join-Path $bk '작업중'
    foreach ($line in $dirty) {
      $rel = $line.Substring(3).Trim('"')
      $src = Join-Path $Root $rel
      if (Test-Path $src -PathType Leaf) { $d = Join-Path $wip $rel; New-Item -ItemType Directory -Force (Split-Path -Parent $d) | Out-Null; Copy-Item $src $d }
    }
  }

  # 3) 개발 로더
  $loader = Join-Path $Root 'loader.user.js'
  if (Test-Path $loader) { Copy-Item $loader $bk; Write-Ok 'loader.user.js' } else { Write-Warn2 'loader.user.js 없음 (예시 파일로 다시 만듦)' }

  # 4) Claude 대화 기록 — 이 프로젝트 폴더 것만. .credentials.json 등 로그인 정보는 넣지 않는다
  $projName = ($Root -replace '[^A-Za-z0-9]', '-')
  $proj = Join-Path $ClaudeDir "projects\$projName"
  if (Test-Path $proj) {
    $dst = Join-Path $bk "claude-projects\$projName"
    & robocopy $proj $dst /E /NFL /NDL /NJH /NJS /NP | Out-Null
    if ($LASTEXITCODE -ge 8) { throw '대화 기록 복사 실패' }
    $mb = [math]::Round(((Get-ChildItem $dst -Recurse -File | Measure-Object Length -Sum).Sum) / 1MB, 1)
    Write-Ok "Claude 대화 기록 ($mb MB)"
  } else { Write-Warn2 "대화 기록 폴더 없음: $proj" }

  # 5) 글꼴
  $fontDst = Join-Path $bk 'fonts'
  $fonts = @(Get-ChildItem (Join-Path $env:LOCALAPPDATA 'Microsoft\Windows\Fonts'), (Join-Path $env:WINDIR 'Fonts') -Filter 'Hakgyoansim*' -File -ErrorAction SilentlyContinue)
  if ($fonts.Count) { New-Item -ItemType Directory -Force $fontDst | Out-Null; $fonts | Copy-Item -Destination $fontDst; Write-Ok "글꼴 $($fonts.Count)개" }
  else { Write-Warn2 '학교안심 그림일기 글꼴 파일을 찾지 못함 (툴킷은 웹폰트로 대신 표시)' }

  # 6) 즐겨찾기 내보내기 JSON (가장 최근 것)
  $fav = Get-ChildItem $Downloads -Filter 'kone-toolkit-*.json' -File -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
  if ($fav) { $fd = Join-Path $bk '즐겨찾기'; New-Item -ItemType Directory -Force $fd | Out-Null; Copy-Item $fav.FullName $fd; Write-Ok "즐겨찾기 ($($fav.Name), $($fav.LastWriteTime.ToString('MM-dd HH:mm')))" }
  else { Write-Warn2 '즐겨찾기 JSON 없음 → 툴킷 [즐겨찾기 라이브러리] → [JSON 내보내기] 후 이 백업을 다시 만들어 주세요.' }

  # 7) 백업 정보
  $head = (& git -C $Root log -1 --format='%h %s')
  @(
    "만든 날짜: $(Get-Date -Format 'yyyy-MM-dd HH:mm')"
    "원래 폴더: $Root"
    "저장소: https://github.com/discord186363i-hash/kone-toolkit"
    "마지막 커밋: $head"
  ) | Set-Content (Join-Path $bk '백업정보.txt') -Encoding UTF8

  # 8) 압축 — 한글 파일명이 깨지지 않도록 UTF-8 이름으로 저장
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  if (Test-Path $Out) { Remove-Item $Out -Force }
  #    (Windows PowerShell 5.1 의 CreateFromDirectory 는 경로를 '\' 로 저장해 다른 압축 프로그램에서 깨질 수 있어 직접 '/' 로 넣는다)
  Add-Type -AssemblyName System.IO.Compression
  $fs = [IO.File]::Open($Out, [IO.FileMode]::CreateNew)
  $zip = New-Object IO.Compression.ZipArchive($fs, [IO.Compression.ZipArchiveMode]::Create, $false, [Text.Encoding]::UTF8)
  try {
    foreach ($file in Get-ChildItem $stage -Recurse -File) {
      $name = $file.FullName.Substring($stage.Length + 1) -replace '\\', '/'
      [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $file.FullName, $name, [IO.Compression.CompressionLevel]::Optimal) | Out-Null
    }
  } finally { $zip.Dispose(); $fs.Dispose() }
  $zmb = [math]::Round((Get-Item $Out).Length / 1MB, 1)
  Write-Host ''
  Write-Host "완료: $Out ($zmb MB)" -ForegroundColor Green
  Write-Host '→ 이 ZIP 파일을 USB 나 구글 드라이브 등 PC 밖으로 옮겨 두세요. (공개 GitHub 에는 올리지 마세요: 대화 기록 포함)'
} finally {
  Remove-Item -Recurse -Force $stage -ErrorAction SilentlyContinue
}
