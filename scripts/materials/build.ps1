# Rebuild presentation and documents on the Windows Codex host.
$ErrorActionPreference = 'Stop'
$env:PYTHONUTF8 = '1'
Push-Location $PSScriptRoot
$oldPath = $env:Path
try {
    # Resolve the application interpreter before adding LibreOffice's own Python to PATH.
    $appPython = Join-Path $PSScriptRoot '../../.venv/Scripts/python.exe'
    if (-not (Test-Path -LiteralPath $appPython)) {
        $appPython = (Get-Command python.exe -CommandType Application | Select-Object -First 1).Source
    }
    $dep = Join-Path $HOME '.cache/codex-runtimes/codex-primary-runtime/dependencies'
    $py = Join-Path $dep 'python/python.exe'
    $node = Join-Path $dep 'node/bin/node.exe'
    $doc = Join-Path $HOME '.codex/plugins/cache/openai-primary-runtime/documents/26.1130.10127/skills/documents/render_docx.py'
    $env:Path = "C:/Program Files/LibreOffice/program;$dep/native/poppler/Library/bin;$oldPath"
    & $appPython -X utf8 case.py
    if ($LASTEXITCODE) { throw "Case assumptions no longer agree with these exhibits." }
    & $py make_docs.py
    if ($LASTEXITCODE) { throw "Word authoring failed." }
    foreach ($entry in @(@('顺路开店_V2作品方案','proposal'),@('符合性声明_本人填写签署前草稿','form'))) {
        $stem=$entry[0]
        $folder=$entry[1]
        & $py $doc "../../deliverables/$stem.docx" --output_dir ".build/$folder" --dpi 91 --emit_pdf
        if ($LASTEXITCODE) { throw "Rendering failed for $stem." }
    }
    Copy-Item -LiteralPath '.build/proposal/顺路开店_V2作品方案.pdf' -Destination '../../deliverables/顺路开店_V2作品方案.pdf'
    if (-not (Test-Path -LiteralPath 'cover.png')) {
        & $appPython -X utf8 cover.py
        if ($LASTEXITCODE) { throw "Cover rendering failed." }
    }
    $previous = @(Get-ChildItem -Path '.build/checked/*.pptx' -ErrorAction SilentlyContinue | Select-Object -ExpandProperty FullName)
    & $node make_deck.mjs
    if ($LASTEXITCODE) { throw "Presentation authoring failed." }
    $checked = @(Get-ChildItem -Path '.build/checked/*.pptx' | Where-Object { $_.FullName -notin $previous })
    if ($checked.Count -ne 1) { throw "Expected one newly validated presentation." }
    Copy-Item -LiteralPath $checked[0].FullName -Destination '../../deliverables/顺路开店_决赛答辩.pptx'
} finally {
    $env:Path = $oldPath
    Pop-Location
}

