param([string]$EnvFile = (Join-Path (Split-Path $PSScriptRoot -Parent) '.env.local'))
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()
$form = New-Object System.Windows.Forms.Form
$form.Text = 'Mraz1VPN — токен Telegram-бота'
$form.Size = New-Object System.Drawing.Size(570,265)
$form.StartPosition = 'CenterScreen'
$form.FormBorderStyle = 'FixedDialog'
$form.MaximizeBox = $false
$form.MinimizeBox = $false
$label = New-Object System.Windows.Forms.Label
$label.Location = New-Object System.Drawing.Point(20,20)
$label.Size = New-Object System.Drawing.Size(520,70)
$label.Text = "Вставь токен @mraz1vpn_bot из @BotFather → /mybots → API Token.`r`nТокен сохранится только в локальном .env.local.`r`nВ чат его отправлять не нужно."
$inputBox = New-Object System.Windows.Forms.TextBox
$inputBox.Location = New-Object System.Drawing.Point(20,100)
$inputBox.Size = New-Object System.Drawing.Size(510,28)
$inputBox.UseSystemPasswordChar = $true
$save = New-Object System.Windows.Forms.Button
$save.Text = 'Сохранить и запустить'
$save.Location = New-Object System.Drawing.Point(310,150)
$save.Size = New-Object System.Drawing.Size(220,38)
$save.Add_Click({
  $tokenText = $inputBox.Text.Trim()
  if ($tokenText -notmatch '^\d+:[A-Za-z0-9_-]{20,}$') {
    [System.Windows.Forms.MessageBox]::Show('Проверь токен: он выглядит как 123456789:AbCdEf...', 'Токен не распознан') | Out-Null
    return
  }
  $content = if (Test-Path -LiteralPath $EnvFile) { [System.IO.File]::ReadAllText($EnvFile) } else { '' }
  if ($content -match '(?m)^BOT_TOKEN=.*$') {
    $content = [regex]::Replace($content, '(?m)^BOT_TOKEN=.*$', ('BOT_TOKEN=' + $tokenText))
  } else {
    $content += "`nBOT_TOKEN=$tokenText`n"
  }
  [System.IO.File]::WriteAllText($EnvFile, $content, (New-Object System.Text.UTF8Encoding($false)))
  $inputBox.Clear()
  $form.Close()
})
$form.Controls.AddRange(@($label,$inputBox,$save))
$form.AcceptButton = $save
$form.Add_Shown({ $inputBox.Focus() })
[void]$form.ShowDialog()
$form.Dispose()
