using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;

namespace EscudoLivreInstaller
{
    internal static class Program
    {
        [STAThread]
        private static void Main(string[] args)
        {
            bool autoUpdate = false;
            if (args != null)
            {
                foreach (string a in args)
                {
                    if (string.Equals(a, "--update", StringComparison.OrdinalIgnoreCase) ||
                        string.Equals(a, "/update", StringComparison.OrdinalIgnoreCase))
                    {
                        autoUpdate = true;
                    }
                }
            }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new InstallerForm(autoUpdate));
        }
    }

    internal sealed class InstallerForm : Form
    {
        private readonly string _installDir = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
            "Escudo Livre"
        );

        private readonly bool _autoUpdate;
        private readonly bool _isUpgrade;
        private ProgressBar _progressBar;
        private Label _statusLabel;
        private Label _percentLabel;
        private Button _installButton;
        private Button _closeButton;
        private bool _installing;

        public InstallerForm(bool autoUpdate)
        {
            _autoUpdate = autoUpdate;
            _isUpgrade = autoUpdate || (Directory.Exists(_installDir) && File.Exists(Path.Combine(_installDir, "app", "server.js")));
            Text = _isUpgrade
                ? "Cartada Final — Atualizador para Windows"
                : "Cartada Final — Instalador para Windows";
            ClientSize = new Size(540, 420);
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MaximizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = ColorTranslator.FromHtml("#EEF2EF");
            Font = new Font("Segoe UI", 9.5f, FontStyle.Regular);

            try
            {
                Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            }
            catch { }

            BuildUi();
            Shown += delegate
            {
                if (_autoUpdate)
                {
                    OnInstallClick(this, EventArgs.Empty);
                }
            };
        }

        private void BuildUi()
        {
            Panel header = new Panel();
            header.Dock = DockStyle.Top;
            header.Height = 92;
            header.Paint += delegate(object sender, PaintEventArgs e)
            {
                Graphics g = e.Graphics;
                g.SmoothingMode = SmoothingMode.AntiAlias;
                Rectangle rect = new Rectangle(0, 0, header.Width, header.Height);
                using (LinearGradientBrush grad = new LinearGradientBrush(
                    rect,
                    ColorTranslator.FromHtml("#062C25"),
                    ColorTranslator.FromHtml("#0E6F5C"),
                    LinearGradientMode.Horizontal))
                {
                    g.FillRectangle(grad, rect);
                }

                // Escudo estilizado com aro dourado sutil
                using (SolidBrush shieldBg = new SolidBrush(Color.FromArgb(34, 255, 255, 255)))
                {
                    g.FillEllipse(shieldBg, 20, 20, 50, 50);
                }
                using (Pen goldRing = new Pen(Color.FromArgb(145, 253, 224, 71), 1.4f))
                {
                    g.DrawEllipse(goldRing, 20, 20, 50, 50);
                }
                using (Pen shieldPen = new Pen(Color.White, 2.2f))
                {
                    Point[] shieldPts = new Point[] {
                        new Point(45, 29),
                        new Point(58, 34),
                        new Point(58, 45),
                        new Point(45, 58),
                        new Point(32, 45),
                        new Point(32, 34)
                    };
                    g.DrawPolygon(shieldPen, shieldPts);
                }

                // Selo discreto a direita
                Rectangle badgeRect = new Rectangle(header.Width - 196, 18, 174, 24);
                using (SolidBrush badgeBg = new SolidBrush(Color.FromArgb(45, 255, 255, 255)))
                {
                    g.FillRectangle(badgeBg, badgeRect);
                }
                using (Font badgeFont = new Font("Segoe UI", 7.8f, FontStyle.Bold))
                using (SolidBrush badgeTxt = new SolidBrush(ColorTranslator.FromHtml("#FEF08A")))
                {
                    g.DrawString("VERSÃO 1.8.5 · BLINDAGEM 24H", badgeFont, badgeTxt, header.Width - 192, 23);
                }
            };

            Label headerTitle = new Label();
            headerTitle.Text = "Cartada Final";
            headerTitle.BackColor = Color.Transparent;
            headerTitle.ForeColor = Color.White;
            headerTitle.Font = new Font("Segoe UI", 18f, FontStyle.Bold);
            headerTitle.AutoSize = true;
            headerTitle.Location = new Point(82, 16);
            header.Controls.Add(headerTitle);

            Label headerSub = new Label();
            headerSub.Text = "Proteção anti-cassinos · A cartada Final das BETS";
            headerSub.BackColor = Color.Transparent;
            headerSub.ForeColor = ColorTranslator.FromHtml("#D6EFEA");
            headerSub.Font = new Font("Segoe UI", 9.5f, FontStyle.Regular);
            headerSub.AutoSize = true;
            headerSub.Location = new Point(84, 52);
            header.Controls.Add(headerSub);

            Panel card = new Panel();
            card.BackColor = Color.White;
            card.Location = new Point(20, 108);
            card.Size = new Size(500, 238);
            card.Paint += delegate(object sender, PaintEventArgs e)
            {
                using (Pen borderPen = new Pen(ColorTranslator.FromHtml("#D0DDD7"), 1))
                {
                    e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
                    e.Graphics.DrawRectangle(borderPen, 0, 0, card.Width - 1, card.Height - 1);
                }
            };

            Label introLabel = new Label();
            introLabel.Text = _isUpgrade
                ? "Atualização encontrada para \"" + _installDir + "\":"
                : "O que será instalado em \"" + _installDir + "\":";
            introLabel.ForeColor = ColorTranslator.FromHtml("#132420");
            introLabel.Font = new Font("Segoe UI", 10f, FontStyle.Bold);
            introLabel.Location = new Point(18, 16);
            introLabel.Size = new Size(464, 24);
            card.Controls.Add(introLabel);

            Label bulletsLabel = new Label();
            bulletsLabel.Text =
                "• Ativação automática em 1 clique — bloqueio de +736.000 cassinos e clones\n" +
                "• Continua ativo em segundo plano 24h mesmo se você fechar a janela\n" +
                "• Protege todos os navegadores, janela anônima e Sentinela Visual OCR\n" +
                "• Trava por PIN do Guardião + aviso automático no WhatsApp";
            bulletsLabel.ForeColor = ColorTranslator.FromHtml("#334B45");
            bulletsLabel.Font = new Font("Segoe UI", 9.5f, FontStyle.Regular);
            bulletsLabel.Location = new Point(18, 48);
            bulletsLabel.Size = new Size(464, 96);
            card.Controls.Add(bulletsLabel);

            _statusLabel = new Label();
            _statusLabel.Text = _isUpgrade
                ? "Pronto para atualizar! Seu PIN, WhatsApp do Guardião e licença serão preservados."
                : "Pronto para instalar. Nenhuma senha ou configuração será pedida nesta tela.";
            _statusLabel.ForeColor = ColorTranslator.FromHtml("#0E6F5C");
            _statusLabel.Font = new Font("Segoe UI", 9f, FontStyle.Bold);
            _statusLabel.Location = new Point(18, 156);
            _statusLabel.Size = new Size(410, 38);
            card.Controls.Add(_statusLabel);

            _percentLabel = new Label();
            _percentLabel.Text = "0%";
            _percentLabel.TextAlign = ContentAlignment.MiddleRight;
            _percentLabel.ForeColor = ColorTranslator.FromHtml("#09362E");
            _percentLabel.Font = new Font("Segoe UI", 9.5f, FontStyle.Bold);
            _percentLabel.Location = new Point(430, 156);
            _percentLabel.Size = new Size(52, 24);
            card.Controls.Add(_percentLabel);

            _progressBar = new ProgressBar();
            _progressBar.Location = new Point(18, 200);
            _progressBar.Size = new Size(464, 20);
            _progressBar.Minimum = 0;
            _progressBar.Maximum = 100;
            _progressBar.Value = 0;
            card.Controls.Add(_progressBar);

            _installButton = new Button();
            _installButton.Text = _isUpgrade ? "Atualizar Cartada Final" : "Instalar Cartada Final";
            _installButton.BackColor = ColorTranslator.FromHtml("#146C5E");
            _installButton.ForeColor = Color.White;
            _installButton.FlatStyle = FlatStyle.Flat;
            _installButton.FlatAppearance.BorderSize = 0;
            _installButton.Font = new Font("Segoe UI", 10.5f, FontStyle.Bold);
            _installButton.Size = new Size(210, 40);
            _installButton.Location = new Point(20, 358);
            _installButton.Cursor = Cursors.Hand;
            _installButton.Click += OnInstallClick;

            _closeButton = new Button();
            _closeButton.Text = "Fechar";
            _closeButton.BackColor = ColorTranslator.FromHtml("#DCE4E0");
            _closeButton.ForeColor = ColorTranslator.FromHtml("#132420");
            _closeButton.FlatStyle = FlatStyle.Flat;
            _closeButton.FlatAppearance.BorderSize = 0;
            _closeButton.Font = new Font("Segoe UI", 10f, FontStyle.Regular);
            _closeButton.Size = new Size(110, 40);
            _closeButton.Location = new Point(410, 358);
            _closeButton.Cursor = Cursors.Hand;
            _closeButton.Click += delegate { Close(); };

            Controls.Add(header);
            Controls.Add(card);
            Controls.Add(_installButton);
            Controls.Add(_closeButton);
        }

        private void SetProgress(int percent, string message)
        {
            if (IsDisposed) return;
            BeginInvoke((Action)delegate
            {
                int val = Math.Max(0, Math.Min(100, percent));
                _progressBar.Value = val;
                _percentLabel.Text = val + "%";
                _statusLabel.Text = message;
            });
        }

        private void OnInstallClick(object sender, EventArgs e)
        {
            if (_installing) return;
            _installing = true;
            _installButton.Enabled = false;
            _closeButton.Enabled = false;
            _statusLabel.ForeColor = ColorTranslator.FromHtml("#146C5E");

            Task.Run((Action)delegate { RunInstallation(); });
        }

        private void RunInstallation()
        {
            string tempZip = Path.Combine(Path.GetTempPath(), "escudo-payload-" + Guid.NewGuid().ToString("N") + ".zip");
            try
            {
                SetProgress(10, "Encerrando processos antigos do Cartada Final (se houver)...");
                StopExistingServices();

                SetProgress(25, "Preparando arquivos do Cartada Final em Program Files...");
                ExtractEmbeddedPayload(tempZip);

                SetProgress(55, "Criando atalhos na Área de Trabalho e no Menu Iniciar...");
                CreateShortcuts();
                RegisterUninstallEntry();

                SetProgress(70, "Ativando blindagem permanente do Windows e iniciando o painel...");
                RunShieldSetup();

                SetProgress(100, _isUpgrade
                    ? "Cartada Final atualizado com sucesso! Seus dados e PIN foram preservados."
                    : "Cartada Final instalado e ativo! Conclua a configuração na janela que abriu.");
                BeginInvoke((Action)delegate
                {
                    _installing = false;
                    _closeButton.Enabled = true;
                    _installButton.Text = _isUpgrade ? "Atualizado" : "Instalado";
                    _closeButton.Focus();
                });
            }
            catch (Exception ex)
            {
                BeginInvoke((Action)delegate
                {
                    _installing = false;
                    _installButton.Enabled = true;
                    _closeButton.Enabled = true;
                    _statusLabel.ForeColor = ColorTranslator.FromHtml("#C93B4B");
                    _statusLabel.Text = "Erro na instalação: " + ex.Message;
                    MessageBox.Show(
                        this,
                        "Não foi possível concluir a instalação:\n\n" + ex.Message,
                        "Cartada Final — Erro",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Error
                    );
                });
            }
            finally
            {
                try
                {
                    if (File.Exists(tempZip)) File.Delete(tempZip);
                }
                catch { }
            }
        }

        private void StopExistingServices()
        {
            string stopCmd =
                "$ErrorActionPreference='SilentlyContinue'; " +
                "foreach ($t in @('EscudoLivreWatchdog','EscudoLivreDns','EscudoLivreServer','EscudoLivreSentinela')) { " +
                "  Stop-ScheduledTask -TaskName $t; Disable-ScheduledTask -TaskName $t " +
                "}; " +
                "Get-CimInstance Win32_Process | Where-Object { " +
                "  $_.ExecutablePath -like '*Escudo Livre*' -or $_.CommandLine -like '*Escudo Livre*' -or " +
                "  $_.CommandLine -like '*app\\server.js*' -or $_.CommandLine -like '*dns-blocker.js*' -or $_.CommandLine -like '*sentinela-visual.ps1*' " +
                "} | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }; " +
                "Get-NetTCPConnection -LocalPort 3845 | Select-Object -ExpandProperty OwningProcess -Unique | Where-Object { $_ -gt 4 } | ForEach-Object { Stop-Process -Id $_ -Force }; " +
                "Get-NetUDPEndpoint -LocalAddress '127.0.0.1' -LocalPort 53 | Select-Object -ExpandProperty OwningProcess -Unique | Where-Object { $_ -gt 4 } | ForEach-Object { Stop-Process -Id $_ -Force }; " +
                "foreach ($d in @('C:\\Program Files\\Escudo Livre','C:\\ProgramData\\EscudoLivre')) { " +
                "  if (Test-Path $d) { " +
                "    & icacls $d /remove:d '*S-1-5-32-545' /T /C /Q 2>$null | Out-Null; " +
                "    & icacls $d /remove:d '*S-1-5-32-544' /T /C /Q 2>$null | Out-Null; " +
                "    & attrib -R \"$d\\*\" /S /D 2>$null | Out-Null " +
                "  } " +
                "}; " +
                "for ($i = 0; $i -lt 13; $i++) { " +
                "  $alive = Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'node.exe' -and $_.ExecutablePath -like '*Escudo Livre*' }; " +
                "  if (-not $alive) { break }; " +
                "  $alive | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }; " +
                "  Start-Sleep -Milliseconds 300 " +
                "}";

            string encoded = Convert.ToBase64String(System.Text.Encoding.Unicode.GetBytes(stopCmd));
            RunHiddenProcess("powershell.exe", "-NoProfile -ExecutionPolicy Bypass -EncodedCommand " + encoded, 25000);
        }

        private void ExtractEmbeddedPayload(string tempZip)
        {
            Assembly asm = Assembly.GetExecutingAssembly();
            using (Stream stream = asm.GetManifestResourceStream("escudo-payload.zip"))
            {
                if (stream == null)
                {
                    throw new InvalidOperationException("Pacote interno do instalador não encontrado.");
                }
                using (FileStream fs = new FileStream(tempZip, FileMode.Create, FileAccess.Write))
                {
                    stream.CopyTo(fs);
                }
            }

            Directory.CreateDirectory(_installDir);
            string fullRoot = Path.GetFullPath(_installDir);
            if (!fullRoot.EndsWith(Path.DirectorySeparatorChar.ToString()))
            {
                fullRoot += Path.DirectorySeparatorChar;
            }

            using (ZipArchive archive = ZipFile.OpenRead(tempZip))
            {
                foreach (ZipArchiveEntry entry in archive.Entries)
                {
                    string rel = entry.FullName.Replace('/', Path.DirectorySeparatorChar);
                    if (string.IsNullOrEmpty(rel)) continue;

                    string targetPath = Path.GetFullPath(Path.Combine(fullRoot, rel));
                    if (!targetPath.StartsWith(fullRoot, StringComparison.OrdinalIgnoreCase)) continue;

                    if (rel.EndsWith(Path.DirectorySeparatorChar.ToString()))
                    {
                        Directory.CreateDirectory(targetPath);
                        continue;
                    }

                    // Preserva dados/QR Code do usuario se ja estiverem instalados
                    if (IsProtectedUserData(rel) && File.Exists(targetPath))
                    {
                        continue;
                    }

                    // Se runtime\node.exe ja existe com o mesmo tamanho, evita conflito de sobrescrita desnecessaria
                    if (rel.Equals("runtime\\node.exe", StringComparison.OrdinalIgnoreCase) && File.Exists(targetPath))
                    {
                        try
                        {
                            FileInfo existingInfo = new FileInfo(targetPath);
                            if (existingInfo.Length == entry.Length)
                            {
                                continue;
                            }
                        }
                        catch { }
                    }

                    string parent = Path.GetDirectoryName(targetPath);
                    if (!string.IsNullOrEmpty(parent)) Directory.CreateDirectory(parent);
                    ExtractWithRetry(entry, targetPath);
                }
            }
        }

        private void ExtractWithRetry(ZipArchiveEntry entry, string targetPath)
        {
            for (int attempt = 1; attempt <= 6; attempt++)
            {
                try
                {
                    entry.ExtractToFile(targetPath, true);
                    return;
                }
                catch (IOException)
                {
                    if (attempt == 6) throw;
                    if (attempt == 3) StopExistingServices();
                    Thread.Sleep(400);
                }
                catch (UnauthorizedAccessException)
                {
                    if (attempt == 6) throw;
                    try
                    {
                        if (File.Exists(targetPath))
                        {
                            File.SetAttributes(targetPath, FileAttributes.Normal);
                            File.Delete(targetPath);
                        }
                    }
                    catch { }
                    if (attempt == 3) StopExistingServices();
                    Thread.Sleep(400);
                }
            }
        }

        private static bool IsProtectedUserData(string relPath)
        {
            string lower = relPath.ToLowerInvariant();
            return lower.StartsWith("app" + Path.DirectorySeparatorChar + "data" + Path.DirectorySeparatorChar);
        }

        private void CreateShortcuts()
        {
            string icoPath = Path.Combine(_installDir, "escudo.ico");
            string startBat = Path.Combine(_installDir, "Iniciar-Escudo-Livre.bat");
            string removeBat = Path.Combine(_installDir, "Remover-Blindagem.bat");

            string desktop = Environment.GetFolderPath(Environment.SpecialFolder.CommonDesktopDirectory);
            if (string.IsNullOrEmpty(desktop) || !Directory.Exists(desktop))
            {
                desktop = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
            }
            if (!string.IsNullOrEmpty(desktop))
            {
                CreateShortcut(Path.Combine(desktop, "Cartada Final.lnk"), startBat, _installDir, icoPath, "Abrir Escudo Livre", 7);
            }

            string programs = Environment.GetFolderPath(Environment.SpecialFolder.CommonPrograms);
            if (string.IsNullOrEmpty(programs) || !Directory.Exists(programs))
            {
                programs = Environment.GetFolderPath(Environment.SpecialFolder.Programs);
            }
            if (!string.IsNullOrEmpty(programs))
            {
                string menuDir = Path.Combine(programs, "Cartada Final");
                Directory.CreateDirectory(menuDir);
                CreateShortcut(Path.Combine(menuDir, "Cartada Final.lnk"), startBat, _installDir, icoPath, "Abrir Escudo Livre", 7);
                string updaterExe = Path.Combine(_installDir, "EscudoLivre-Atualizador-PC.exe");
                if (File.Exists(updaterExe))
                {
                    CreateShortcut(Path.Combine(menuDir, "Atualizar Cartada Final.lnk"), updaterExe, _installDir, icoPath, "Atualizar o Escudo Livre mantendo PIN e dados", 1);
                }
                CreateShortcut(Path.Combine(menuDir, "Remover Blindagem (PIN do Guardião).lnk"), removeBat, _installDir, icoPath, "Remover proteção com o PIN do Guardião", 1);
            }
        }

        private static void CreateShortcut(string shortcutPath, string targetPath, string workDir, string iconPath, string desc, int windowStyle)
        {
            Type shellType = Type.GetTypeFromProgID("WScript.Shell");
            if (shellType == null) return;
            dynamic shell = Activator.CreateInstance(shellType);
            try
            {
                dynamic lnk = shell.CreateShortcut(shortcutPath);
                lnk.TargetPath = targetPath;
                lnk.WorkingDirectory = workDir;
                lnk.Description = desc;
                lnk.WindowStyle = windowStyle;
                if (File.Exists(iconPath))
                {
                    lnk.IconLocation = iconPath + ",0";
                }
                lnk.Save();
            }
            catch { }
        }

        private void RegisterUninstallEntry()
        {
            try
            {
                using (RegistryKey key = Registry.LocalMachine.CreateSubKey(@"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\EscudoLivre"))
                {
                    if (key == null) return;
                    key.SetValue("DisplayName", "Cartada Final");
                    key.SetValue("DisplayVersion", "1.8.5");
                    key.SetValue("Publisher", "A cartada Final das BETS — Cartada Final");
                    key.SetValue("DisplayIcon", Path.Combine(_installDir, "escudo.ico"));
                    key.SetValue("InstallLocation", _installDir);
                    key.SetValue("UninstallString", "cmd.exe /c \"\"" + Path.Combine(_installDir, "Remover-Blindagem.bat") + "\"\"");
                    key.SetValue("NoModify", 1, RegistryValueKind.DWord);
                    key.SetValue("NoRepair", 1, RegistryValueKind.DWord);
                }
            }
            catch { }
        }

        private void RunShieldSetup()
        {
            string scriptPath = Path.Combine(_installDir, "pc-agent", "escudo-windows.ps1");
            if (!File.Exists(scriptPath))
            {
                throw new FileNotFoundException("Script de configuração não encontrado.", scriptPath);
            }

            string args = string.Format("-NoProfile -ExecutionPolicy Bypass -File \"{0}\" -Acao assistente", scriptPath);
            int exitCode = RunHiddenProcess("powershell.exe", args, 120000);
            if (exitCode != 0)
            {
                throw new InvalidOperationException("O configurador do Windows retornou código " + exitCode + ".");
            }
        }

        private static int RunHiddenProcess(string fileName, string arguments, int timeoutMs)
        {
            ProcessStartInfo psi = new ProcessStartInfo();
            psi.FileName = fileName;
            psi.Arguments = arguments;
            psi.UseShellExecute = false;
            psi.CreateNoWindow = true;

            using (Process proc = Process.Start(psi))
            {
                if (proc == null) return -1;
                if (!proc.WaitForExit(timeoutMs))
                {
                    try { proc.Kill(); } catch { }
                    return -2;
                }
                return proc.ExitCode;
            }
        }
    }
}
