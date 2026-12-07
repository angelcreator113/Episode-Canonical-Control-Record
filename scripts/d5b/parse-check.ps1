param([string]$Path)
$full = (Resolve-Path $Path).Path
Write-Output ("file   : " + $full)
Write-Output ("sha256 : " + (Get-FileHash $full -Algorithm SHA256).Hash.ToLower())
Write-Output ("host   : PowerShell " + $PSVersionTable.PSVersion.ToString())
$tokens = $null; $errors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile($full, [ref]$tokens, [ref]$errors)
Write-Output ("tokens : " + $tokens.Count)
Write-Output ("errors : " + $errors.Count)
foreach ($e in $errors) {
  Write-Output ("  ERR " + $e.Extent.StartLineNumber + ":" + $e.Extent.StartColumnNumber + "  " + $e.Message)
}
if ($errors.Count -eq 0) { Write-Output "PARSE: OK" } else { Write-Output "PARSE: FAILED" }

# --- constructs that parse on PS7 but NOT on Windows PowerShell 5.1 ---
$bad = @()
foreach ($t in $tokens) {
  $k = $t.Kind.ToString()
  if ($k -in @('QuestionMark','QuestionQuestion','QuestionQuestionEquals','QuestionDot','QuestionLBracket','AndAnd','OrOr')) {
    $bad += ("  PS7-ONLY token " + $k + " at line " + $t.Extent.StartLineNumber)
  }
}
if ($bad.Count -eq 0) { Write-Output "PS7-ONLY SYNTAX: none found" } else { $bad | ForEach-Object { Write-Output $_ }; Write-Output "PS7-ONLY SYNTAX: PRESENT" }

# --- functions / params that exist only on PS6+ ---
$text = Get-Content $full -Raw
foreach ($p in @('-SkipHttpErrorCheck','-Form','-AsHashtable','-UseBasicParsing:$false','ForEach-Object -Parallel','Get-Error','ConvertFrom-Json -Depth','-AllowUnencryptedAuthentication','-ResponseHeadersVariable','-SkipCertificateCheck','-RetryIntervalSec','-MaximumRetryCount')) {
  if ($text.Contains($p)) { Write-Output ("  PS6+ PARAM " + $p) }
}
Write-Output "PS6+ PARAM SCAN: done"
