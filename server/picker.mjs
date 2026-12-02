import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Opens a native Windows folder selection dialog via PowerShell STA.
 * Prefers the modern Explorer IFileOpenDialog (FOS_PICKFOLDERS), falling back
 * to WinForms FolderBrowserDialog if COM creation fails.
 */
export function pickLocalFolder(initialPath) {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      resolve({
        cancelled: true,
        error: '原生文件夹选择器仅支持 Windows，请使用“浏览目录”或“输入路径”。',
      });
      return;
    }

    const validInitial =
      initialPath && typeof initialPath === 'string' && fs.existsSync(initialPath)
        ? path.resolve(initialPath)
        : '';
    const initialBase64 = Buffer.from(validInitial, 'utf8').toString('base64');

    const psScript = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()

$initPath = ''
try {
  $initPath = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${initialBase64}'))
} catch {}

$owner = New-Object System.Windows.Forms.Form
$owner.TopMost = $true
$owner.ShowInTaskbar = $false
$owner.FormBorderStyle = [System.Windows.Forms.FormBorderStyle]::None
$owner.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen
$owner.Opacity = 0
$owner.Size = New-Object System.Drawing.Size(1, 1)

$csharp = @'
using System;
using System.Runtime.InteropServices;

namespace NovelReaderNative {
  public static class FolderPicker {
    [Flags]
    private enum FOS : uint {
      FOS_PICKFOLDERS = 0x00000020,
      FOS_FORCEFILESYSTEM = 0x00000040,
      FOS_PATHMUSTEXIST = 0x00000800
    }

    [ComImport]
    [Guid("DC1C5A9C-E88A-4DDE-A5A1-60F82A20AEF7")]
    private class FileOpenDialogRCW {}

    [ComImport]
    [Guid("42F85136-DB7E-439C-85F1-E4075D135FC8")]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IFileDialog {
      [PreserveSig] int Show(IntPtr parent);
      void SetFileTypes(uint cFileTypes, IntPtr rgFilterSpec);
      void SetFileTypeIndex(uint iFileType);
      void GetFileTypeIndex(out uint piFileType);
      void Advise(IntPtr pfde, out uint pdwCookie);
      void Unadvise(uint dwCookie);
      void SetOptions(FOS fos);
      void GetOptions(out FOS pfos);
      void SetDefaultFolder(IShellItem psi);
      void SetFolder(IShellItem psi);
      void GetFolder(out IShellItem ppsi);
      void GetCurrentSelection(out IShellItem ppsi);
      void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string pszName);
      void GetFileName([MarshalAs(UnmanagedType.LPWStr)] out string pszName);
      void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string pszTitle);
      void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string pszText);
      void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string pszLabel);
      void GetResult(out IShellItem ppsi);
      void AddPlace(IShellItem psi, int alignment);
      void SetDefaultExtension([MarshalAs(UnmanagedType.LPWStr)] string pszDefaultExtension);
      void Close(int hr);
      void SetClientGuid(ref Guid guid);
      void ClearClientData();
      void SetFilter(IntPtr pFilter);
    }

    [ComImport]
    [Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE")]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IShellItem {
      void BindToHandler(IntPtr pbc, ref Guid bhid, ref Guid riid, out IntPtr ppv);
      void GetParent(out IShellItem ppsi);
      void GetDisplayName(uint sigdnName, [MarshalAs(UnmanagedType.LPWStr)] out string ppszName);
      void GetAttributes(uint sfgaoMask, out uint psfgaoAttribs);
      void Compare(IShellItem psi, uint hint, out int piOrder);
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = true)]
    private static extern int SHCreateItemFromParsingName(
      [MarshalAs(UnmanagedType.LPWStr)] string pszPath,
      IntPtr pbc,
      ref Guid riid,
      [MarshalAs(UnmanagedType.Interface)] out IShellItem ppv);

    private const uint SIGDN_FILESYSPATH = 0x80058000;
    private const int ERROR_CANCELLED = unchecked((int)0x800704C7);

    public static string Pick(IntPtr hwndOwner, string title, string initialPath) {
      IFileDialog dialog = (IFileDialog)(new FileOpenDialogRCW());
      try {
        FOS options;
        dialog.GetOptions(out options);
        dialog.SetOptions(options | FOS.FOS_PICKFOLDERS | FOS.FOS_FORCEFILESYSTEM | FOS.FOS_PATHMUSTEXIST);
        if (!string.IsNullOrEmpty(title)) {
          dialog.SetTitle(title);
        }
        if (!string.IsNullOrEmpty(initialPath)) {
          Guid iid = typeof(IShellItem).GUID;
          IShellItem folderItem;
          if (SHCreateItemFromParsingName(initialPath, IntPtr.Zero, ref iid, out folderItem) == 0 && folderItem != null) {
            dialog.SetFolder(folderItem);
            Marshal.ReleaseComObject(folderItem);
          }
        }
        int hr = dialog.Show(hwndOwner);
        if (hr == ERROR_CANCELLED) return null;
        if (hr != 0) Marshal.ThrowExceptionForHR(hr);
        IShellItem resultItem;
        dialog.GetResult(out resultItem);
        if (resultItem == null) return null;
        try {
          string path;
          resultItem.GetDisplayName(SIGDN_FILESYSPATH, out path);
          return path;
        } finally {
          Marshal.ReleaseComObject(resultItem);
        }
      } finally {
        Marshal.ReleaseComObject(dialog);
      }
    }
  }
}
'@

try {
  $owner.Show()
  $owner.Activate()
  [System.Windows.Forms.Application]::DoEvents()

  $picked = $null
  $nativeTried = $false
  try {
    if (-not ('NovelReaderNative.FolderPicker' -as [type])) {
      Add-Type -TypeDefinition $csharp -Language CSharp
    }
    $nativeTried = $true
    $picked = [NovelReaderNative.FolderPicker]::Pick($owner.Handle, '选择包含小说 (.txt / .md) 的本地文件夹', $initPath)
  } catch {
    if (-not $nativeTried) {
      $fb = New-Object System.Windows.Forms.FolderBrowserDialog
      $fb.Description = '选择包含小说 (.txt / .md) 的本地文件夹'
      $fb.ShowNewFolderButton = $false
      if ($initPath -and (Test-Path -LiteralPath $initPath)) {
        $fb.SelectedPath = $initPath
      }
      try {
        if ($fb.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK -and $fb.SelectedPath) {
          $picked = $fb.SelectedPath
        }
      } finally {
        $fb.Dispose()
      }
    } else {
      throw
    }
  }

  if ($picked) {
    Write-Output ('OK:' + $picked)
  } else {
    Write-Output 'CANCEL'
  }
} finally {
  $owner.Dispose()
}
`;

    const encoded = Buffer.from(psScript, 'utf16le').toString('base64');
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-STA', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded],
      { windowsHide: true },
    );

    let stdout = '';
    let stderr = '';

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });

    child.on('error', (err) => {
      resolve({
        cancelled: true,
        error: `无法拉起系统文件夹选择框 (${err.message})，可使用“浏览目录”或直接输入路径。`,
      });
    });

    child.on('close', (code) => {
      const lines = stdout
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      const okLine = lines.find((l) => l.startsWith('OK:'));
      if (okLine) {
        const picked = okLine.slice(3).trim();
        resolve({ cancelled: false, path: picked });
        return;
      }
      if (lines.includes('CANCEL') && code === 0) {
        resolve({ cancelled: true });
        return;
      }
      if (code === 0 && !stderr.trim()) {
        resolve({ cancelled: true });
        return;
      }
      resolve({
        cancelled: true,
        error: `系统文件夹选择框异常 (${stderr.trim() || `退出码 ${code}`})，可使用“浏览目录”或直接输入路径。`,
      });
    });
  });
}

/**
 * Opens a native Windows single-file selection dialog (.txt / .md) via PowerShell STA + WinForms OpenFileDialog.
 */
export function pickLocalFile(initialPath) {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      resolve({
        cancelled: true,
        error: '原生文件选择器仅支持 Windows，请直接粘贴本地文件路径。',
      });
      return;
    }

    let initDir = '';
    if (initialPath && typeof initialPath === 'string' && fs.existsSync(initialPath)) {
      const resolved = path.resolve(initialPath);
      initDir = fs.statSync(resolved).isDirectory() ? resolved : path.dirname(resolved);
    }
    const initBase64 = Buffer.from(initDir, 'utf8').toString('base64');

    const psScript = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()

$initDir = ''
try {
  $initDir = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${initBase64}'))
} catch {}

$owner = New-Object System.Windows.Forms.Form
$owner.TopMost = $true
$owner.ShowInTaskbar = $false
$owner.FormBorderStyle = [System.Windows.Forms.FormBorderStyle]::None
$owner.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen
$owner.Opacity = 0
$owner.Size = New-Object System.Drawing.Size(1, 1)

$dialog = New-Object System.Windows.Forms.OpenFileDialog
$dialog.Title = '选择小说文档 (.txt / .md)'
$dialog.Filter = '小说文档 (*.txt;*.md)|*.txt;*.md|所有文件 (*.*)|*.*'
$dialog.CheckFileExists = $true
$dialog.Multiselect = $false
if ($initDir -and (Test-Path -LiteralPath $initDir)) {
  $dialog.InitialDirectory = $initDir
}

try {
  $owner.Show()
  $owner.Activate()
  [System.Windows.Forms.Application]::DoEvents()
  if ($dialog.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK -and $dialog.FileName) {
    Write-Output ('OK:' + $dialog.FileName)
  } else {
    Write-Output 'CANCEL'
  }
} finally {
  $dialog.Dispose()
  $owner.Dispose()
}
`;

    const encoded = Buffer.from(psScript, 'utf16le').toString('base64');
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-STA', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded],
      { windowsHide: true },
    );

    let stdout = '';
    let stderr = '';

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });

    child.on('error', (err) => {
      resolve({
        cancelled: true,
        error: `无法拉起系统文件选择框 (${err.message})，可直接粘贴文件路径。`,
      });
    });

    child.on('close', (code) => {
      const lines = stdout
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      const okLine = lines.find((l) => l.startsWith('OK:'));
      if (okLine) {
        resolve({ cancelled: false, path: okLine.slice(3).trim() });
        return;
      }
      if ((lines.includes('CANCEL') || !stderr.trim()) && code === 0) {
        resolve({ cancelled: true });
        return;
      }
      resolve({
        cancelled: true,
        error: `系统文件选择框异常 (${stderr.trim() || `退出码 ${code}`})，可直接粘贴文件路径。`,
      });
    });
  });
}
