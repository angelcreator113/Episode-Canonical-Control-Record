# D5b Stage B v4 pre-flight -- READ ONLY. Items 4, 5 and 6.
# Sends two hash-verified scripts to i-016395bb5f7a51a0b. Neither writes
# anything: no file is changed, no service restarted, no row inserted or
# updated. Each decodes, checks its SHA-256, and refuses to run on a mismatch.
$ErrorActionPreference = 'Stop'
$Inst = 'i-016395bb5f7a51a0b'

$CMDS = @(
  @{ Name = 'items 4+5  postdeploy.sh  sha256 f0519be22282ba3dbcf64a96f4a10f19719861fabfdd42171b36316662c8a675'; Text = 'set -u; EXP=f0519be22282ba3dbcf64a96f4a10f19719861fabfdd42171b36316662c8a675; rm -f /tmp/postdeploy.sh; printf %s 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 | base64 -d | gunzip > /tmp/postdeploy.sh; DEC=$?; if test $DEC -ne 0; then echo DECODE-FAILED rc=$DEC; rm -f /tmp/postdeploy.sh; exit 90; fi; set -- $(sha256sum /tmp/postdeploy.sh); GOT=$1; echo expected: $EXP; echo actual: $GOT; if test x$GOT != x$EXP; then echo VERIFY-FAILED -- script NOT executed; rm -f /tmp/postdeploy.sh; exit 91; fi; echo VERIFY-OK -- executing; bash /tmp/postdeploy.sh; RC=$?; rm -f /tmp/postdeploy.sh /tmp/p8; echo SCRIPT-RC=$RC; if test $RC -ne 0; then echo INCOMPLETE-OR-ABORTED -- do not read the output as complete; fi; exit $RC' },
  @{ Name = 'item 6     fixtures.sh    sha256 9a74c59cb3cf064642c0c74b69667b775bc8ed6689732d1e59d0027141a557b7'; Text = 'set -u; EXP=9a74c59cb3cf064642c0c74b69667b775bc8ed6689732d1e59d0027141a557b7; rm -f /tmp/fixtures.sh; printf %s H4sIAAAAAAAC/6VWW3OiSBR+51ecMO6iu7YC0Uxiyq01kYlWOUgp1Mw+WVxa6RoEQmMuO8l/38Mlalhzq+GFvpzL9319Ds2no/aGJ22HhW0a3oBjc1/4BMOuA/PUXlG4gJsOxAkly4Ct/LQJLKVrOAFCYKYNhjDVJ/+0YDC/HI8hCoP7FnrPtYl2aRZT0CMY63NtZjbBMoYDU2vCEPdNDaIEhsNJbhHbnN9GiQeMYzIWptRrCZymQDa4yWK6tFkgXPbbfrSm7Y2zCdNNu+VG4ZKt2jRmPPIo8eiNMB9Nv/U/e54nn7q4oioO6SiyQ+zlyTFZyrJ7cux03LMzRdCMvp3ZdZenRHZOZdI5ts+IrXZU4p04rnfWVVWl2xEE6voRiF9kAHoXUxehAfej2x7gU8vyiYdMSlA9qGmGKAhsCUeQUo6MEhBrl20E20LBxXNIfRrCLoKlZ7oOLiYa+m7tMr1dOwyjFFyfuj8yL0iiW44B6B1LQT6HJSsks8+hVcmRrf9pC6N+7efwYjGazs0eeTwHvZjrg69aPresYsHC88oXDLNYMKYz9Oh2jtXHjEpB5F9MMhKBRMVQ3w0t63VeJYZ2mbtdpoSMXgaVhbDHW5+aOV1urynYfEsdHMrCFdgOp2H6XIddWs9BGS3r79qoVzPMNqIUhOt6A36CcWUM5vNv09mwLxYkyykyF3H3cqrrWMYLc/xVm1pmX5Eh5tcBkO9ABuk1EL/kH+PbMHFgFdSBeKUcLr4VEdS/flfO4VEQjLF+1a/Vr0HkNMA6AUVsbPUU72rZvghHfRwrryuYI/GYl0tmh/yWJh+Sahs0D8Rt5qFM9bz1liD9xqWMU47mAXxqe0BUHLkbPHZXIYoqN54L/qS4AnlzZEmLBtkji2gfHkCCEMH1pWzsRnZAuUvr2VJTqoebIGhIjcLMQy/spIWdVox3G71eSu/SpqRbk8mTm5tQG3dLn2KCprBMonWOjcOtTxOawemDlHewJDbEKgM3wo9M7zmDfK3+R+OtYHvfAWUbWIWnj0KhziFpUpYGVW3ytao4We4F8yqm5eohWT6uZs6xRFyhqRn7iu0RK0V7WbNX4r0lmkODKFxhTUdFiftVEd+ZCdvFe9LvzUM7xmpwExanQNdxel9JaHOahQ93ajppwtb1wmWB91OK/dZoSignZpKKjpbuKSd5OAlogCGkMGpCQMNV6kN+OMW4GgYoAn/3qXTw27eJA+ZiA5SlmnWZh3f7BVFl9QSb+DOZm4Mr7SJv1Wq7vlzsWZws44FIhbq7msou9KxwX5D3Gcgtq7ziDwJFmw+ceR7nBaBo+0GsXYCbiLl0waNNgi/8ZaEphyX+xmT1uL3wX8F3yL+AWnovXmgIeR9FwEK6KELhLwFeAige3x7h20d50P/XcCCXyGV2yqKwiuRdOPb9fxFJHCfRjR38X5B3Inny/yiM8XfTmmnEmGlfJuOrkUmGU10Thf8A/OjHNWALAAA= | base64 -d | gunzip > /tmp/fixtures.sh; DEC=$?; if test $DEC -ne 0; then echo DECODE-FAILED rc=$DEC; rm -f /tmp/fixtures.sh; exit 90; fi; set -- $(sha256sum /tmp/fixtures.sh); GOT=$1; echo expected: $EXP; echo actual: $GOT; if test x$GOT != x$EXP; then echo VERIFY-FAILED -- script NOT executed; rm -f /tmp/fixtures.sh; exit 91; fi; echo VERIFY-OK -- executing; bash /tmp/fixtures.sh; RC=$?; rm -f /tmp/fixtures.sh /tmp/p8; echo SCRIPT-RC=$RC; if test $RC -ne 0; then echo INCOMPLETE-OR-ABORTED -- do not read the output as complete; fi; exit $RC' }
)

foreach ($c in $CMDS) {
  Write-Host ''
  Write-Host ('== ' + $c.Name) -ForegroundColor Cyan
  $tmp = Join-Path $env:TEMP ('pf-' + [guid]::NewGuid().ToString('N') + '.json')
  try {
    @{ commands = @($c.Text) } | ConvertTo-Json -Compress | Set-Content -Path $tmp -Encoding ascii
    $id = [string](aws ssm send-command --instance-ids $Inst --document-name AWS-RunShellScript --parameters "file://$tmp" --query "Command.CommandId" --output text)
    if ([string]::IsNullOrWhiteSpace($id)) { Write-Host '   SEND FAILED' -ForegroundColor Red; continue }
    Write-Host "   CommandId: $id"
    $status = 'Pending'; $n = 0
    while (($status -eq 'Pending' -or $status -eq 'InProgress') -and $n -lt 40) {
      Start-Sleep -Seconds 6; $n++
      $status = (aws ssm get-command-invocation --command-id $id --instance-id $Inst --query "Status" --output text)
    }
    $rc  = (aws ssm get-command-invocation --command-id $id --instance-id $Inst --query "ResponseCode" --output text)
    $out = (aws ssm get-command-invocation --command-id $id --instance-id $Inst --query "StandardOutputContent" --output text)
    $err = (aws ssm get-command-invocation --command-id $id --instance-id $Inst --query "StandardErrorContent" --output text)
    Write-Host "   Status=$status ResponseCode=$rc"
    Write-Host $out
    if ($err -and $err -ne 'None' -and $err.Trim()) { Write-Host "   stderr: $err" -ForegroundColor Yellow }
  } finally { Remove-Item $tmp -ErrorAction SilentlyContinue }
}
Write-Host ''
Write-Host 'PREFLIGHT SENT -- paste the whole output back for reconciliation.' -ForegroundColor Green
