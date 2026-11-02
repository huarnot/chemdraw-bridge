param(
  [Parameter(Mandatory = $true)][string]$RequestFile,
  [Parameter(Mandatory = $true)][string]$ResultFile
)

$ErrorActionPreference = 'Stop'
$exitCode = 0
$stage = 'init'
$app = $null
$document = $null
$startedHere = $false
$beforeIds = @()
$newIds = @()
$shapeInfo = @{}

function Save-Result($payload) {
  try {
    $json = $payload | ConvertTo-Json -Depth 8
    [IO.File]::WriteAllText($ResultFile, $json, (New-Object Text.UTF8Encoding($false)))
  } catch {}
}

try {
  $request = Get-Content -LiteralPath $RequestFile -Raw -Encoding UTF8 | ConvertFrom-Json
  $kind = [string]$request.kind
  $target = [string]$request.target
  $cdx = [string]$request.cdx
  $slideNumber = [int]$request.slide

  if ([string]::IsNullOrWhiteSpace($target)) { throw 'No target file.' }
  if ([string]::IsNullOrWhiteSpace($cdx) -or -not (Test-Path -LiteralPath $cdx)) {
    throw 'The ChemDraw .cdx file is missing.'
  }

  $stage = 'com-create'
  if ($kind -eq 'word') {
    $beforeIds = @(Get-Process -Name WINWORD -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id)
    $app = New-Object -ComObject Word.Application
    $newIds = @(Get-Process -Name WINWORD -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id |
      Where-Object { $beforeIds -notcontains $_ })
    $startedHere = ($newIds.Count -gt 0)
    $app.Visible = $false
    $app.DisplayAlerts = 0

    $stage = 'open-document'
    if (Test-Path -LiteralPath $target) {
      $document = $app.Documents.Open($target)
    } else {
      $document = $app.Documents.Add()
    }
    $document.Activate()
    $app.Selection.EndKey(6) | Out-Null

    $stage = 'insert-ole'
    $shape = $document.InlineShapes.AddOLEObject('ChemDraw.Document.6.0', $cdx, $false, $false)
    if ($shape -eq $null) { throw 'Word could not insert the ChemDraw OLE object.' }
    try {
      if ([double]$shape.Width -gt 450) {
        $shape.LockAspectRatio = -1
        $shape.Width = 450
      }
    } catch {}
    $shapeInfo = @{ width = [double]$shape.Width; height = [double]$shape.Height }

    $stage = 'save-document'
    $saved = $false
    for ($attempt = 0; $attempt -lt 5; $attempt++) {
      try {
        $document.SaveAs([ref]$target)
        $saved = $true
        break
      } catch {
        Start-Sleep -Milliseconds 600
      }
    }
    if (-not $saved) { throw 'Word could not save the target document.' }
    $document.Close(0)
    $document = $null
    Save-Result @{ ok = $true; kind = 'word'; stage = 'done'; shape = $shapeInfo }
  } elseif ($kind -eq 'powerpoint') {
    $beforeIds = @(Get-Process -Name POWERPNT -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id)
    $app = New-Object -ComObject PowerPoint.Application
    $newIds = @(Get-Process -Name POWERPNT -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id |
      Where-Object { $beforeIds -notcontains $_ })
    $startedHere = ($newIds.Count -gt 0)
    try { $app.Visible = -1 } catch {}

    $stage = 'open-presentation'
    if (Test-Path -LiteralPath $target) {
      $presentation = $app.Presentations.Open($target, $false, $false, $false)
    } else {
      $presentation = $app.Presentations.Add()
    }

    $stage = 'select-slide'
    if ($presentation.Slides.Count -eq 0) {
      $slide = $presentation.Slides.Add(1, 12)
    } elseif ($slideNumber -gt 0 -and $slideNumber -le $presentation.Slides.Count) {
      $slide = $presentation.Slides.Item($slideNumber)
    } else {
      $slide = $presentation.Slides.Add($presentation.Slides.Count + 1, 12)
    }

    $stage = 'insert-ole'
    $slideWidth = [double]$presentation.PageSetup.SlideWidth
    $slideHeight = [double]$presentation.PageSetup.SlideHeight
    $aspect = [double]$request.aspect
    if ($aspect -le 0) { $aspect = 1.4 }
    $maxWidth = [Math]::Min(520, $slideWidth - 80)
    $maxHeight = $slideHeight - 100
    $shapeWidth = $maxWidth
    $shapeHeight = $shapeWidth / $aspect
    if ($shapeHeight -gt $maxHeight) {
      $shapeHeight = $maxHeight
      $shapeWidth = $shapeHeight * $aspect
    }
    $left = ($slideWidth - $shapeWidth) / 2
    $top = ($slideHeight - $shapeHeight) / 2
    $shape = $slide.Shapes.AddOLEObject($left, $top, $shapeWidth, $shapeHeight, 'ChemDraw.Document.6.0', $cdx)
    if ($shape -eq $null) { throw 'PowerPoint could not insert the ChemDraw OLE object.' }
    try {
      $shape.LockAspectRatio = -1
      $shape.Width = $shapeWidth
      $shape.Height = $shapeHeight
      $shape.Left = $left
      $shape.Top = $top
    } catch {}
    $shapeInfo = @{ width = [double]$shape.Width; height = [double]$shape.Height }

    $stage = 'save-presentation'
    $saved = $false
    for ($attempt = 0; $attempt -lt 5; $attempt++) {
      try {
        $presentation.SaveAs($target)
        $saved = $true
        break
      } catch {
        Start-Sleep -Milliseconds 700
      }
    }
    if (-not $saved) { throw 'PowerPoint could not save the target presentation.' }
    $presentation.Close()
    $presentation = $null
    Save-Result @{ ok = $true; kind = 'powerpoint'; stage = 'done'; slide = [int]$slide.SlideIndex; shape = $shapeInfo }
  } else {
    throw "Unsupported target kind: $kind"
  }
} catch {
  Save-Result @{ ok = $false; stage = $stage; error = $_.Exception.Message }
  $exitCode = 1
} finally {
  if ($document -ne $null) { try { $document.Close(0) } catch {} }
  if ($app -ne $null) {
    try { $app.Quit() } catch {}
    Start-Sleep -Milliseconds 800
    foreach ($processId in ($newIds | Select-Object -Unique)) {
      $proc = Get-Process -Id $processId -ErrorAction SilentlyContinue
      if ($proc -ne $null) { try { Stop-Process -Id $processId -Force } catch {} }
    }
  }
}

exit $exitCode
