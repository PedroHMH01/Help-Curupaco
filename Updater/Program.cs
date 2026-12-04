using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;

namespace HelpGojo.Updater
{
    internal static class Program
    {
        private static readonly string InstallDirectory = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "Programs",
            "Help Gojo Updater");
        private static readonly string InstalledExecutable = Path.Combine(
            InstallDirectory,
            "HelpGojo-Updater.exe");

        [STAThread]
        private static void Main()
        {
            bool createdNew;
            string installedExecutableToStart = null;
            using (var mutex = new System.Threading.Mutex(
                true,
                "Local\\HelpGojoUpdater",
                out createdNew))
            {
                if (!createdNew)
                {
                    return;
                }

                try
                {
                    if (!InstallIfNeeded())
                    {
                        installedExecutableToStart = InstalledExecutable;
                    }
                    else
                    {
                        RegisterAtLogon();
                        Application.EnableVisualStyles();
                        Application.SetCompatibleTextRenderingDefault(false);
                        Application.Run(new UpdaterContext());
                    }
                }
                catch (Exception exception)
                {
                    MessageBox.Show(
                        exception.Message,
                        "Help Gojo Updater",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Error);
                }
            }

            if (installedExecutableToStart != null)
            {
                try
                {
                    var startInfo = new System.Diagnostics.ProcessStartInfo(installedExecutableToStart);
                    startInfo.UseShellExecute = true;
                    System.Diagnostics.Process.Start(startInfo);
                }
                catch (Exception exception)
                {
                    MessageBox.Show(
                        exception.Message,
                        "Help Gojo Updater",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Error);
                }
            }
        }

        private static bool InstallIfNeeded()
        {
            string currentPath = Path.GetFullPath(Assembly.GetExecutingAssembly().Location);
            string installedPath = Path.GetFullPath(InstalledExecutable);
            if (string.Equals(currentPath, installedPath, StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }

            Directory.CreateDirectory(InstallDirectory);
            string temporaryPath = installedPath + ".new";
            try
            {
                File.Copy(currentPath, temporaryPath, true);
                ReplaceFile(temporaryPath, installedPath);
            }
            finally
            {
                if (File.Exists(temporaryPath))
                {
                    File.Delete(temporaryPath);
                }
            }
            return false;
        }

        private static void RegisterAtLogon()
        {
            using (RegistryKey key = Registry.CurrentUser.CreateSubKey(
                @"Software\Microsoft\Windows\CurrentVersion\Run"))
            {
                if (key == null)
                {
                    throw new InvalidOperationException(
                        "Não foi possível registrar o início automático do atualizador.");
                }

                key.SetValue(
                    "HelpGojoUpdater",
                    "\"" + InstalledExecutable + "\"",
                    RegistryValueKind.String);
            }
        }

        private static void ReplaceFile(string temporaryPath, string destinationPath)
        {
            if (File.Exists(destinationPath))
            {
                File.Replace(temporaryPath, destinationPath, null);
            }
            else
            {
                File.Move(temporaryPath, destinationPath);
            }
        }
    }

    internal sealed class UpdaterContext : ApplicationContext
    {
        private readonly NotifyIcon _trayIcon;
        private readonly Icon _trayIconImage;
        private readonly ToolStripMenuItem _checkMenuItem;
        private bool _isChecking;

        public UpdaterContext()
        {
            _checkMenuItem = new ToolStripMenuItem("Verificar atualizações agora");
            _checkMenuItem.Click += delegate { CheckForUpdates(true); };

            var openFolderMenuItem = new ToolStripMenuItem("Abrir pasta do Help Gojo");
            openFolderMenuItem.Click += delegate { OpenDestinationFolder(); };

            var openChromeExtensionsMenuItem = new ToolStripMenuItem("Abrir extensões do Chrome");
            openChromeExtensionsMenuItem.Click += delegate { OpenChromeExtensions(); };

            var exitMenuItem = new ToolStripMenuItem("Sair");
            exitMenuItem.Click += delegate { ExitThread(); };

            var menu = new ContextMenuStrip();
            menu.Items.Add(_checkMenuItem);
            menu.Items.Add(openChromeExtensionsMenuItem);
            menu.Items.Add(openFolderMenuItem);
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add(exitMenuItem);

            _trayIcon = new NotifyIcon();
            _trayIconImage = CreateTrayIcon();
            _trayIcon.Icon = _trayIconImage;
            _trayIcon.Text = "Help Gojo Updater";
            _trayIcon.ContextMenuStrip = menu;
            _trayIcon.Visible = true;
            _trayIcon.DoubleClick += delegate { OpenDestinationFolder(); };

            CheckForUpdates(false);
        }

        protected override void ExitThreadCore()
        {
            _trayIcon.Visible = false;
            _trayIcon.Dispose();
            _trayIconImage.Dispose();
            base.ExitThreadCore();
        }

        private async void CheckForUpdates(bool manual)
        {
            if (_isChecking)
            {
                if (manual)
                {
                    ShowNotification("Uma verificação já está em andamento.", ToolTipIcon.Info);
                }
                return;
            }

            _isChecking = true;
            _checkMenuItem.Enabled = false;
            try
            {
                SyncResult result = await RepositoryUpdater.CheckAndSyncAsync();
                ShowNotification(result.Message, ToolTipIcon.Info);
            }
            catch (Exception exception)
            {
                ShowNotification("A verificação falhou: " + exception.Message, ToolTipIcon.Error);
            }
            finally
            {
                _isChecking = false;
                _checkMenuItem.Enabled = true;
            }
        }

        private void OpenDestinationFolder()
        {
            try
            {
                string destination = RepositoryUpdater.DestinationDirectory;
                Directory.CreateDirectory(destination);
                System.Diagnostics.Process.Start("explorer.exe", "\"" + destination + "\"");
            }
            catch (Exception exception)
            {
                ShowNotification("Não foi possível abrir a pasta: " + exception.Message, ToolTipIcon.Error);
            }
        }

        private void OpenChromeExtensions()
        {
            try
            {
                string chromeExecutable = FindChromeExecutable();
                if (chromeExecutable == null)
                {
                    throw new FileNotFoundException("O Google Chrome não foi encontrado neste computador.");
                }

                var startInfo = new System.Diagnostics.ProcessStartInfo(
                    chromeExecutable,
                    "chrome://extensions/");
                startInfo.UseShellExecute = false;
                System.Diagnostics.Process.Start(startInfo);
                ShowNotification(
                    "Chrome aberto. Ative o Modo do desenvolvedor > Carregar sem compactação e selecione a pasta Help Gojo em Documentos.",
                    ToolTipIcon.Info);
            }
            catch (Exception exception)
            {
                ShowNotification(
                    "Não foi possível abrir as extensões do Chrome: " + exception.Message,
                    ToolTipIcon.Error);
            }
        }

        private static string FindChromeExecutable()
        {
            string[] candidates =
            {
                Registry.GetValue(
                    @"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe",
                    string.Empty,
                    null) as string,
                Registry.GetValue(
                    @"HKEY_LOCAL_MACHINE\Software\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe",
                    string.Empty,
                    null) as string,
                Registry.GetValue(
                    @"HKEY_LOCAL_MACHINE\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe",
                    string.Empty,
                    null) as string,
                Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
                    "Google",
                    "Chrome",
                    "Application",
                    "chrome.exe"),
                Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86),
                    "Google",
                    "Chrome",
                    "Application",
                    "chrome.exe"),
                Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "Google",
                    "Chrome",
                    "Application",
                    "chrome.exe")
            };

            return candidates
                .Where(candidate => !string.IsNullOrWhiteSpace(candidate))
                .Select(candidate => candidate.Trim().Trim('"'))
                .FirstOrDefault(File.Exists);
        }

        private void ShowNotification(string message, ToolTipIcon icon)
        {
            string shortMessage = message.Length > 240 ? message.Substring(0, 237) + "..." : message;
            _trayIcon.ShowBalloonTip(5000, "Help Gojo", shortMessage, icon);
        }

        private static Icon CreateTrayIcon()
        {
            Icon icon = Icon.ExtractAssociatedIcon(Assembly.GetExecutingAssembly().Location);
            if (icon == null)
            {
                throw new InvalidOperationException("O ícone do Help Gojo não foi encontrado no executável.");
            }
            return icon;
        }
    }

    internal sealed class SyncResult
    {
        public string Message { get; set; }
    }

    internal sealed class SyncState
    {
        public string CommitSha { get; set; }
        public Dictionary<string, string> ManagedFiles { get; set; }
    }

    internal static class RepositoryUpdater
    {
        private const string ApiUrl =
            "https://api.github.com/repos/PedroHMH01/Help-Curupaco/commits/main";
        private const string ArchiveUrl =
            "https://api.github.com/repos/PedroHMH01/Help-Curupaco/zipball/";
        private const int MaximumArchiveBytes = 250 * 1024 * 1024;
        private const long MaximumFileBytes = 128L * 1024 * 1024;
        private const long MaximumExpandedBytes = 750L * 1024 * 1024;

        private static readonly string StateDirectory = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "HelpGojoUpdater");
        private static readonly string StatePath = Path.Combine(StateDirectory, "sync-state.json");
        private static readonly HttpClient HttpClient = CreateHttpClient();

        public static string DestinationDirectory
        {
            get
            {
                return Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments),
                    "Help Gojo");
            }
        }

        public static async Task<SyncResult> CheckAndSyncAsync()
        {
            Directory.CreateDirectory(StateDirectory);
            string commitSha = await GetLatestCommitShaAsync();
            SyncState previousState = LoadState();

            if (IsAlreadySynchronized(previousState, commitSha))
            {
                return new SyncResult { Message = "O Help Gojo já está atualizado." };
            }

            byte[] archiveBytes = await DownloadArchiveAsync(commitSha);
            string stagingDirectory = Path.Combine(
                StateDirectory,
                "staging-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(stagingDirectory);
            try
            {
                Dictionary<string, string> downloadedFiles =
                    ExtractArchive(archiveBytes, stagingDirectory);
                int updatedCount;
                int preservedCount;
                Dictionary<string, string> newManagedFiles = InstallFiles(
                    stagingDirectory,
                    DestinationDirectory,
                    previousState.ManagedFiles,
                    downloadedFiles,
                    out updatedCount,
                    out preservedCount);

                SaveState(new SyncState
                {
                    CommitSha = commitSha,
                    ManagedFiles = newManagedFiles
                });

                string message = updatedCount == 0
                    ? "A sincronização foi concluída."
                    : "Help Gojo atualizado (" + updatedCount + " arquivo(s)).";
                if (preservedCount > 0)
                {
                    message += " " + preservedCount +
                        " arquivo(s) local(is) alterado(s) foram preservado(s).";
                }

                return new SyncResult { Message = message };
            }
            finally
            {
                DeleteStagingDirectory(stagingDirectory);
            }
        }

        private static HttpClient CreateHttpClient()
        {
            ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12;
            var client = new HttpClient();
            client.Timeout = TimeSpan.FromMinutes(3);
            client.DefaultRequestHeaders.UserAgent.ParseAdd("HelpGojoUpdater/1.0");
            client.DefaultRequestHeaders.Accept.ParseAdd("application/vnd.github+json");
            return client;
        }

        private static async Task<string> GetLatestCommitShaAsync()
        {
            using (HttpResponseMessage response = await HttpClient.GetAsync(ApiUrl))
            {
                string json = await response.Content.ReadAsStringAsync();
                EnsureSuccess(response, json);

                var serializer = new JavaScriptSerializer();
                Dictionary<string, object> commit =
                    serializer.Deserialize<Dictionary<string, object>>(json);
                object sha;
                if (commit == null || !commit.TryGetValue("sha", out sha) ||
                    string.IsNullOrWhiteSpace(Convert.ToString(sha)))
                {
                    throw new InvalidDataException("A resposta do GitHub não contém o identificador do commit.");
                }
                return Convert.ToString(sha);
            }
        }

        private static async Task<byte[]> DownloadArchiveAsync(string commitSha)
        {
            using (HttpResponseMessage response =
                await HttpClient.GetAsync(ArchiveUrl + Uri.EscapeDataString(commitSha)))
            {
                if (!response.IsSuccessStatusCode)
                {
                    EnsureSuccess(response, await response.Content.ReadAsStringAsync());
                }
                byte[] bytes = await response.Content.ReadAsByteArrayAsync();
                if (bytes.Length == 0 || bytes.Length > MaximumArchiveBytes)
                {
                    throw new InvalidDataException("O arquivo do repositório está vazio ou excede o limite permitido.");
                }
                return bytes;
            }
        }

        private static void EnsureSuccess(HttpResponseMessage response, string body)
        {
            if (response.IsSuccessStatusCode)
            {
                return;
            }

            string detail = string.IsNullOrWhiteSpace(body)
                ? response.ReasonPhrase
                : body.Trim();
            if (detail.Length > 300)
            {
                detail = detail.Substring(0, 300) + "...";
            }
            throw new HttpRequestException(
                "GitHub respondeu com HTTP " + (int)response.StatusCode + ": " + detail);
        }

        private static SyncState LoadState()
        {
            if (!File.Exists(StatePath))
            {
                return new SyncState
                {
                    CommitSha = string.Empty,
                    ManagedFiles = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
                };
            }

            string json = File.ReadAllText(StatePath, Encoding.UTF8);
            var serializer = new JavaScriptSerializer();
            SyncState state = serializer.Deserialize<SyncState>(json);
            if (state == null || state.ManagedFiles == null)
            {
                throw new InvalidDataException("O estado local do atualizador está inválido.");
            }
            state.ManagedFiles = new Dictionary<string, string>(
                state.ManagedFiles,
                StringComparer.OrdinalIgnoreCase);
            return state;
        }

        private static bool IsAlreadySynchronized(SyncState state, string commitSha)
        {
            if (state == null || !string.Equals(
                state.CommitSha,
                commitSha,
                StringComparison.OrdinalIgnoreCase) ||
                !Directory.Exists(DestinationDirectory))
            {
                return false;
            }

            foreach (string relativePath in state.ManagedFiles.Keys)
            {
                if (!File.Exists(GetDestinationPath(DestinationDirectory, relativePath)))
                {
                    return false;
                }
            }
            return true;
        }

        private static Dictionary<string, string> ExtractArchive(byte[] bytes, string stagingDirectory)
        {
            var extracted = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            long expandedBytes = 0;

            using (var stream = new MemoryStream(bytes))
            using (var archive = new ZipArchive(stream, ZipArchiveMode.Read))
            {
                ZipArchiveEntry firstFile = archive.Entries.FirstOrDefault(
                    entry => !string.IsNullOrEmpty(entry.Name));
                if (firstFile == null)
                {
                    throw new InvalidDataException("O arquivo do repositório não contém arquivos.");
                }

                string firstPath = firstFile.FullName.Replace('\\', '/');
                int rootSeparator = firstPath.IndexOf('/');
                if (rootSeparator <= 0)
                {
                    throw new InvalidDataException("A estrutura do arquivo do repositório é inválida.");
                }
                string archiveRoot = firstPath.Substring(0, rootSeparator + 1);

                foreach (ZipArchiveEntry entry in archive.Entries)
                {
                    if (string.IsNullOrEmpty(entry.Name))
                    {
                        continue;
                    }
                    if (!entry.FullName.Replace('\\', '/').StartsWith(
                        archiveRoot,
                        StringComparison.Ordinal))
                    {
                        throw new InvalidDataException("O arquivo do repositório contém caminhos inesperados.");
                    }

                    string relativePath = NormalizeArchivePath(
                        entry.FullName.Replace('\\', '/').Substring(archiveRoot.Length));
                    if (relativePath == null)
                    {
                        continue;
                    }
                    if (extracted.ContainsKey(relativePath))
                    {
                        throw new InvalidDataException("O arquivo contém caminhos duplicados.");
                    }
                    if (entry.Length > MaximumFileBytes)
                    {
                        throw new InvalidDataException("Um arquivo do repositório excede o limite permitido.");
                    }

                    expandedBytes += entry.Length;
                    if (expandedBytes > MaximumExpandedBytes || extracted.Count >= 10000)
                    {
                        throw new InvalidDataException("O conteúdo do repositório excede os limites permitidos.");
                    }

                    string stagedPath = GetDestinationPath(stagingDirectory, relativePath);
                    Directory.CreateDirectory(Path.GetDirectoryName(stagedPath));
                    using (Stream input = entry.Open())
                    using (var output = new FileStream(stagedPath, FileMode.CreateNew, FileAccess.Write))
                    {
                        input.CopyTo(output);
                    }
                    extracted.Add(relativePath, CalculateFileHash(stagedPath));
                }
            }

            return extracted;
        }

        private static string NormalizeArchivePath(string relativePath)
        {
            string normalized = relativePath.Replace('\\', '/').Trim('/');
            string[] segments = normalized.Split('/');
            if (segments.Length == 0 ||
                segments.Any(segment =>
                    string.IsNullOrWhiteSpace(segment) ||
                    segment == "." ||
                    segment == ".." ||
                    segment.IndexOf(':') >= 0))
            {
                throw new InvalidDataException("O arquivo do repositório contém um caminho inválido.");
            }

            if (segments.Any(segment => string.Equals(segment, ".git", StringComparison.OrdinalIgnoreCase)))
            {
                return null;
            }

            return string.Join(Path.DirectorySeparatorChar.ToString(), segments);
        }

        private static Dictionary<string, string> InstallFiles(
            string stagingDirectory,
            string destinationDirectory,
            Dictionary<string, string> previousFiles,
            Dictionary<string, string> downloadedFiles,
            out int updatedCount,
            out int preservedCount)
        {
            Directory.CreateDirectory(destinationDirectory);
            var newManagedFiles = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            updatedCount = 0;
            preservedCount = 0;

            foreach (KeyValuePair<string, string> file in downloadedFiles)
            {
                string stagedPath = GetDestinationPath(stagingDirectory, file.Key);
                string destinationPath = GetDestinationPath(destinationDirectory, file.Key);
                string previousHash;
                if (File.Exists(destinationPath) &&
                    previousFiles.TryGetValue(file.Key, out previousHash) &&
                    !string.Equals(
                        CalculateFileHash(destinationPath),
                        previousHash,
                        StringComparison.OrdinalIgnoreCase))
                {
                    preservedCount++;
                    newManagedFiles.Add(file.Key, file.Value);
                    continue;
                }

                Directory.CreateDirectory(Path.GetDirectoryName(destinationPath));
                string temporaryPath = destinationPath + ".helpgojo-" + Guid.NewGuid().ToString("N");
                try
                {
                    File.Copy(stagedPath, temporaryPath, false);
                    ReplaceFile(temporaryPath, destinationPath);
                }
                finally
                {
                    if (File.Exists(temporaryPath))
                    {
                        File.Delete(temporaryPath);
                    }
                }
                updatedCount++;
                newManagedFiles.Add(file.Key, file.Value);
            }

            foreach (KeyValuePair<string, string> previousFile in previousFiles)
            {
                if (downloadedFiles.ContainsKey(previousFile.Key))
                {
                    continue;
                }

                string destinationPath = GetDestinationPath(destinationDirectory, previousFile.Key);
                if (!File.Exists(destinationPath))
                {
                    continue;
                }
                if (string.Equals(
                    CalculateFileHash(destinationPath),
                    previousFile.Value,
                    StringComparison.OrdinalIgnoreCase))
                {
                    File.Delete(destinationPath);
                }
                else
                {
                    preservedCount++;
                }
            }

            return newManagedFiles;
        }

        private static string GetDestinationPath(string rootDirectory, string relativePath)
        {
            string root = Path.GetFullPath(rootDirectory);
            string path = Path.GetFullPath(Path.Combine(root, relativePath));
            string rootPrefix = root.TrimEnd(Path.DirectorySeparatorChar) +
                Path.DirectorySeparatorChar;
            if (!path.StartsWith(rootPrefix, StringComparison.OrdinalIgnoreCase))
            {
                throw new InvalidDataException("Um caminho do repositório saiu da pasta de destino.");
            }
            return path;
        }

        private static string CalculateFileHash(string path)
        {
            using (SHA256 sha = SHA256.Create())
            using (FileStream stream = File.OpenRead(path))
            {
                return BitConverter.ToString(sha.ComputeHash(stream))
                    .Replace("-", string.Empty)
                    .ToLowerInvariant();
            }
        }

        private static void ReplaceFile(string temporaryPath, string destinationPath)
        {
            if (File.Exists(destinationPath))
            {
                File.Replace(temporaryPath, destinationPath, null);
            }
            else
            {
                File.Move(temporaryPath, destinationPath);
            }
        }

        private static void SaveState(SyncState state)
        {
            var serializer = new JavaScriptSerializer();
            string json = serializer.Serialize(state);
            string temporaryPath = StatePath + ".new";
            File.WriteAllText(temporaryPath, json, new UTF8Encoding(false));
            if (File.Exists(StatePath))
            {
                File.Replace(temporaryPath, StatePath, null);
            }
            else
            {
                File.Move(temporaryPath, StatePath);
            }
        }

        private static void DeleteStagingDirectory(string path)
        {
            if (Directory.Exists(path))
            {
                Directory.Delete(path, true);
            }
        }

    }
}
