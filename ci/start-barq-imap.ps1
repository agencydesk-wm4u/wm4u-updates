$ErrorActionPreference='Continue'
$shots = Join-Path $env:GITHUB_WORKSPACE 'repo\ci-shots'
$dir = Join-Path $env:GITHUB_WORKSPACE 'repo\ci'
$log = Join-Path $shots 'pre-barq.txt'
function Note([string]$t){ $t | Tee-Object -FilePath $log -Append }
Note 'PRE: starting the local IMAP test server'
Start-Process -FilePath 'node' -ArgumentList @((Join-Path $dir 'imap-test-server.js'), '--imap', '1143', '--http', '8081', '--user', 'test@example.com', '--pass', 'test123') -WindowStyle Hidden
$up = $false
for($i=0; $i -lt 30; $i++){
  try { $r = Invoke-RestMethod 'http://127.0.0.1:8081/state' -TimeoutSec 2; $up = $true; break } catch { Start-Sleep -Milliseconds 500 }
}
Note ('PRE: control port up = ' + $up)
$ud = Join-Path $env:APPDATA 'Barq'
New-Item -ItemType Directory -Force $ud | Out-Null
$mb1 = @{
  id='mb1'; label='صندوق الاختبار (IMAP محلي)'; host='127.0.0.1'; port=1025; user='test@example.com'; pass='test123';
  fromName='Test Sender'; fromEmail='test@example.com'; dailyCap=40; spacingSec=90;
  imapHost='127.0.0.1'; imapPort=1143; imapPlain=$true
}
$mb2 = @{
  id='mb2'; label='صندوق بدون خانات IMAP'; host='smtp.localhost.invalid'; port=587; user='test@example.com'; pass='test123';
  fromName='Test Sender'; fromEmail='test@example.com'; dailyCap=40; spacingSec=90
}
$data = @{ mailboxes = @($mb1, $mb2) }
$data | ConvertTo-Json -Depth 8 | Set-Content (Join-Path $ud 'data.json') -Encoding UTF8
Note ('PRE: data.json written to ' + (Join-Path $ud 'data.json') + ' with 2 mailboxes')
