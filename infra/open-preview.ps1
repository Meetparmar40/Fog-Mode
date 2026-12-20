# Open the private sandbox page without logging a temporary URL.
$ErrorActionPreference = 'Stop'
$env:AWS_PAGER = ''
$bucket = aws cloudformation describe-stacks --region us-east-1 --stack-name fog-mode-sandbox-artifacts --query "Stacks[0].Outputs[?OutputKey=='Bucket'].OutputValue | [0]" --output text
if ($LASTEXITCODE -ne 0 -or $bucket -notmatch '^fog-mode-sandbox-artifacts-assets-[a-z0-9]+$') {
  throw 'Private preview bucket not found. Check your active AWS profile.'
}
$link = aws s3 presign "s3://$bucket/preview/index.html" --region us-east-1 --expires-in 300
if ($LASTEXITCODE -ne 0 -or $link -notmatch '^https://[a-z0-9.-]+\.amazonaws\.com/') {
  throw 'Could not sign the private preview.'
}
Start-Process -FilePath $link
