using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Net;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace EscudoLivreUpdater
{
    internal static class Program
    {
        [STAThread]
        private static void Main(string[] args)
        {
            ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072 | SecurityProtocolType.Tls12;
            bool autoStart = false;
            if (args != null)
            {
                foreach (string a in args)
                {
                    if (string.Equals(a, "--auto", StringComparison.OrdinalIgnoreCase) ||
                        string.Equals(a, "/auto", StringComparison.OrdinalIgnoreCase))
                    {
                        autoStart = true;
                    }
                }
            }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new UpdaterForm(autoStart));
        }
    }

    internal sealed class UpdaterForm : Form
    {
        private const string VersionApiUrl = "https://cartada-final.onrender.com/api/version";
        private const string GithubLatestApiUrl = "https://api.github.com/repos/nielvendas7-png/escudo-livre/releases/latest";
        private const string FallbackInstallerUrl = "https://github.com/nielvendas7-png/escudo-livre/releases/latest/download/EscudoLivre-Instalador-PC.exe";

        private readonly bool _autoStart;
        private ProgressBar _progressBar;
        private Label _statusLabel;
        private Label _percentLabel;
        private Button _updateButton;
        private Button _closeButton;
        private bool _running;

        public UpdaterForm(bool autoStart)
        {
            _autoStart = autoStart;
            Text = "Cartada Final — Atualizador Oficial";
            ClientSize = new Size(520, 340);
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
                if (_autoStart)
                {
                    StartUpdate();
                }
            };
        }

        private void BuildUi()
        {
            Panel header = new Panel();
            header.Dock = DockStyle.Top;
            header.Height = 88;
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
                using (SolidBrush shieldBg = new SolidBrush(Color.FromArgb(34, 255, 255, 255)))
                {
                    g.FillEllipse(shieldBg, 20, 18, 48, 48);
                }
                using (Pen goldRing = new Pen(Color.FromArgb(165, 253, 224, 71), 1.5f))
                {
                    g.DrawEllipse(goldRing, 20, 18, 48, 48);
                }
                using (Pen shieldPen = new Pen(Color.White, 2.2f))
                {
                    Point[] pts = new Point[] {
                        new Point(44, 27),
                        new Point(56, 32),
                        new Point(56, 42),
                        new Point(44, 54),
                        new Point(32, 42),
                        new Point(32, 32)
                    };
                    g.DrawPolygon(shieldPen, pts);
                }
            };

            Label title = new Label();
            title.Text = "Atualizar Cartada Final";
            title.BackColor = Color.Transparent;
            title.ForeColor = Color.White;
            title.Font = new Font("Segoe UI", 16.5f, FontStyle.Bold);
            title.AutoSize = true;
            title.Location = new Point(80, 16);
            header.Controls.Add(title);

            Label sub = new Label();
            sub.Text = "Atualização segura · Mantém PIN, WhatsApp e licença";
            sub.BackColor = Color.Transparent;
            sub.ForeColor = ColorTranslator.FromHtml("#D6EFEA");
            sub.Font = new Font("Segoe UI", 9.2f, FontStyle.Regular);
            sub.AutoSize = true;
            sub.Location = new Point(82, 49);
            header.Controls.Add(sub);

            Panel card = new Panel();
            card.BackColor = Color.White;
            card.Location = new Point(20, 104);
            card.Size = new Size(480, 164);
            card.Paint += delegate(object sender, PaintEventArgs e)
            {
                using (Pen borderPen = new Pen(ColorTranslator.FromHtml("#D0DDD7"), 1))
                {
                    e.Graphics.DrawRectangle(borderPen, 0, 0, card.Width - 1, card.Height - 1);
                }
            };

            Label info = new Label();
            info.Text =
                "• Baixa automaticamente a versão mais recente do Cartada Final\n" +
                "• Preserva seu PIN do Guardião, conexão do WhatsApp e licença\n" +
                "• Reinicia a proteção 24h automaticamente ao concluir";
            info.ForeColor = ColorTranslator.FromHtml("#334B45");
            info.Font = new Font("Segoe UI", 9.3f, FontStyle.Regular);
            info.Location = new Point(16, 16);
            info.Size = new Size(448, 66);
            card.Controls.Add(info);

            _statusLabel = new Label();
            _statusLabel.Text = "Pronto para baixar e aplicar a nova versão.";
            _statusLabel.ForeColor = ColorTranslator.FromHtml("#0E6F5C");
            _statusLabel.Font = new Font("Segoe UI", 9f, FontStyle.Bold);
            _statusLabel.Location = new Point(16, 92);
            _statusLabel.Size = new Size(392, 32);
            card.Controls.Add(_statusLabel);

            _percentLabel = new Label();
            _percentLabel.Text = "0%";
            _percentLabel.TextAlign = ContentAlignment.MiddleRight;
            _percentLabel.ForeColor = ColorTranslator.FromHtml("#09362E");
            _percentLabel.Font = new Font("Segoe UI", 9.5f, FontStyle.Bold);
            _percentLabel.Location = new Point(412, 92);
            _percentLabel.Size = new Size(52, 24);
            card.Controls.Add(_percentLabel);

            _progressBar = new ProgressBar();
            _progressBar.Location = new Point(16, 128);
            _progressBar.Size = new Size(448, 20);
            _progressBar.Minimum = 0;
            _progressBar.Maximum = 100;
            card.Controls.Add(_progressBar);

            _updateButton = new Button();
            _updateButton.Text = "Atualizar Agora";
            _updateButton.BackColor = ColorTranslator.FromHtml("#146C5E");
            _updateButton.ForeColor = Color.White;
            _updateButton.FlatStyle = FlatStyle.Flat;
            _updateButton.FlatAppearance.BorderSize = 0;
            _updateButton.Font = new Font("Segoe UI", 10.5f, FontStyle.Bold);
            _updateButton.Size = new Size(190, 40);
            _updateButton.Location = new Point(20, 282);
            _updateButton.Cursor = Cursors.Hand;
            _updateButton.Click += delegate { StartUpdate(); };

            _closeButton = new Button();
            _closeButton.Text = "Fechar";
            _closeButton.BackColor = ColorTranslator.FromHtml("#DCE4E0");
            _closeButton.ForeColor = ColorTranslator.FromHtml("#132420");
            _closeButton.FlatStyle = FlatStyle.Flat;
            _closeButton.FlatAppearance.BorderSize = 0;
            _closeButton.Font = new Font("Segoe UI", 10f, FontStyle.Regular);
            _closeButton.Size = new Size(110, 40);
            _closeButton.Location = new Point(390, 282);
            _closeButton.Cursor = Cursors.Hand;
            _closeButton.Click += delegate { Close(); };

            Controls.Add(header);
            Controls.Add(card);
            Controls.Add(_updateButton);
            Controls.Add(_closeButton);
        }

        private void SetProgress(int percent, string message)
        {
            if (IsDisposed) return;
            BeginInvoke((Action)delegate
            {
                int v = Math.Max(0, Math.Min(100, percent));
                _progressBar.Value = v;
                _percentLabel.Text = v + "%";
                _statusLabel.Text = message;
            });
        }

        private void StartUpdate()
        {
            if (_running) return;
            _running = true;
            _updateButton.Enabled = false;
            _closeButton.Enabled = false;
            _statusLabel.ForeColor = ColorTranslator.FromHtml("#0E6F5C");

            Task.Run((Action)delegate { RunUpdateFlow(); });
        }

        private static string ResolveGithubLatestInstallerUrl()
        {
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create(GithubLatestApiUrl);
                req.Method = "GET";
                req.Timeout = 7000;
                req.ReadWriteTimeout = 7000;
                req.UserAgent = "EscudoLivre-Updater/1.8";
                using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                using (StreamReader sr = new StreamReader(resp.GetResponseStream()))
                {
                    string json = sr.ReadToEnd();
                    MatchCollection matches = Regex.Matches(json, "\"browser_download_url\"\\s*:\\s*\"([^\"]+EscudoLivre-Instalador-PC[^\"]*\\.exe)\"", RegexOptions.IgnoreCase);
                    if (matches.Count > 0)
                    {
                        return matches[0].Groups[1].Value.Replace("\\/", "/");
                    }
                }
            }
            catch { }
            return FallbackInstallerUrl;
        }

        private static string ResolveDownloadUrl()
        {
            string fromGithub = ResolveGithubLatestInstallerUrl();
            if (!string.IsNullOrEmpty(fromGithub) && fromGithub != FallbackInstallerUrl)
            {
                return fromGithub;
            }
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create(VersionApiUrl);
                req.Method = "GET";
                req.Timeout = 5000;
                req.ReadWriteTimeout = 5000;
                req.UserAgent = "EscudoLivre-Updater/1.8";
                using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                using (StreamReader sr = new StreamReader(resp.GetResponseStream()))
                {
                    string json = sr.ReadToEnd();
                    Match m = Regex.Match(json, "\"pcInstallerUrl\"\\s*:\\s*\"([^\"]+)\"");
                    if (m.Success)
                    {
                        string candidate = m.Groups[1].Value.Replace("\\/", "/");
                        if (candidate.StartsWith("https://github.com/nielvendas7-png/escudo-livre/", StringComparison.OrdinalIgnoreCase) ||
                            candidate.StartsWith("https://cartada-final.onrender.com/", StringComparison.OrdinalIgnoreCase))
                        {
                            return candidate;
                        }
                    }
                }
            }
            catch { }
            return FallbackInstallerUrl;
        }

        private void RunUpdateFlow()
        {
            string tempExe = Path.Combine(Path.GetTempPath(), "EscudoLivre-Update-" + Guid.NewGuid().ToString("N") + ".exe");
            try
            {
                SetProgress(5, "Verificando versão mais recente no servidor...");
                string downloadUrl = ResolveDownloadUrl();

                SetProgress(10, "Baixando nova versão do Cartada Final...");
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create(downloadUrl);
                req.AllowAutoRedirect = true;
                req.Timeout = 20000;
                req.ReadWriteTimeout = 30000;
                req.UserAgent = "EscudoLivre-Updater/1.8";

                using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                using (Stream input = resp.GetResponseStream())
                using (FileStream output = new FileStream(tempExe, FileMode.Create, FileAccess.Write))
                {
                    long total = resp.ContentLength;
                    byte[] buffer = new byte[65536];
                    long downloaded = 0;
                    int read;
                    int lastPct = 10;
                    while ((read = input.Read(buffer, 0, buffer.Length)) > 0)
                    {
                        output.Write(buffer, 0, read);
                        downloaded += read;
                        if (total > 0)
                        {
                            int pct = 10 + (int)((downloaded * 80L) / total);
                            if (pct > lastPct)
                            {
                                lastPct = pct;
                                double mb = Math.Round(downloaded / 1048576.0, 1);
                                double totMb = Math.Round(total / 1048576.0, 1);
                                SetProgress(pct, string.Format("Baixando atualização ({0:0.0} / {1:0.0} MB)...", mb, totMb));
                            }
                        }
                    }
                }

                SetProgress(94, "Validando arquivo baixado...");
                FileInfo fi = new FileInfo(tempExe);
                if (!fi.Exists || fi.Length < 1048576)
                {
                    throw new InvalidOperationException("O arquivo baixado parece incompleto. Verifique sua conexão com a internet.");
                }
                byte[] header = new byte[2];
                using (FileStream fs = File.OpenRead(tempExe))
                {
                    fs.Read(header, 0, 2);
                }
                if (header[0] != (byte)'M' || header[1] != (byte)'Z')
                {
                    throw new InvalidOperationException("O arquivo baixado não é um executável Windows válido.");
                }

                SetProgress(100, "Iniciando atualização automática...");
                ProcessStartInfo psi = new ProcessStartInfo();
                psi.FileName = tempExe;
                psi.Arguments = "--update";
                psi.UseShellExecute = true;
                Process.Start(psi);

                BeginInvoke((Action)delegate { Close(); });
            }
            catch (Exception ex)
            {
                try { if (File.Exists(tempExe)) File.Delete(tempExe); } catch { }
                BeginInvoke((Action)delegate
                {
                    _running = false;
                    _updateButton.Enabled = true;
                    _closeButton.Enabled = true;
                    _statusLabel.ForeColor = ColorTranslator.FromHtml("#C93B4B");
                    _statusLabel.Text = "Falha na atualização: " + ex.Message;
                    MessageBox.Show(
                        this,
                        "Não foi possível baixar a atualização:\n\n" + ex.Message,
                        "Cartada Final — Erro na Atualização",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Error
                    );
                });
            }
        }
    }
}
