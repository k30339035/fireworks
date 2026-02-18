param(
  [Parameter(Mandatory=$true)][string]$InputFile,
  [string]$OutputFile
)

if (-not (Test-Path $InputFile)) {
  Write-Error "Input file not found: $InputFile"
  exit 1
}

if ([string]::IsNullOrWhiteSpace($OutputFile)) {
  $base = [System.IO.Path]::Combine(
    [System.IO.Path]::GetDirectoryName($InputFile),
    [System.IO.Path]::GetFileNameWithoutExtension($InputFile)
  )
  $OutputFile = "${base}_hq.mp4"
}

ffmpeg -y -i "$InputFile" `
  -vf "hqdn3d=1.2:1.2:6:6,unsharp=5:5:0.8:3:3:0.2" `
  -c:v libx264 -preset slow -crf 16 -pix_fmt yuv420p `
  -c:a aac -b:a 192k `
  -movflags +faststart `
  "$OutputFile"

Write-Host "Done: $OutputFile"
