// Windows 11 會把「背景程式」（例如排程工作在最小化視窗裡啟動的 Cabine）放進節能模式（EcoQoS）：
// 跑在效率核心、時脈壓低，辨識從 8 秒變 30 秒、模型載入慢 3 倍。這裡對自己和 AI 工作程式關掉節能節流。
// 用 PowerShell 呼叫 SetProcessInformation(ProcessPowerThrottling)，不需要額外套件；其他系統什麼都不做。
import { spawn } from 'node:child_process';

// 只用 ASCII：Windows PowerShell 5.1 讀 UTF-8 腳本會把中文弄壞
const CS = `
using System; using System.Runtime.InteropServices;
public static class CabinePT {
  [StructLayout(LayoutKind.Sequential)] public struct S { public uint V; public uint C; public uint M; }
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint a, bool i, uint p);
  [DllImport("kernel32.dll")] static extern bool SetProcessInformation(IntPtr h, int c, ref S s, uint n);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  public static bool Off(uint pid) {
    IntPtr h = OpenProcess(0x0200, false, pid);
    if (h == IntPtr.Zero) return false;
    S s = new S(); s.V = 1; s.C = 5; s.M = 0;
    bool ok = SetProcessInformation(h, 4, ref s, (uint)Marshal.SizeOf(typeof(S)));
    CloseHandle(h);
    return ok;
  }
}`;

/** 關掉這些程序的節能節流。失敗只記一行，不影響其他功能。 */
export function unthrottle(...pids) {
  if (process.platform !== 'win32' || process.env.UNTHROTTLE === 'off') return Promise.resolve(false);
  const list = pids.filter((p) => Number.isInteger(p) && p > 0);
  if (!list.length) return Promise.resolve(false);
  const script = `Add-Type -TypeDefinition @'\n${CS}\n'@; ${list.map((p) => `[Console]::Out.WriteLine('${p}=' + [CabinePT]::Off(${p}))`).join('; ')}`;
  return new Promise((resolve) => {
    const ps = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let err = '', out = '';
    ps.stdout.on('data', (d) => { out += d; });
    ps.stderr.on('data', (d) => { err += d; });
    ps.on('error', () => resolve(false));
    ps.on('exit', (code) => {
      const ok = !code && /=True/.test(out) && !/=False/.test(out);
      // stderr 常有 PowerShell 的進度訊息（#< CLIXML），只有真的沒設成功才提示
      if (!ok) console.warn('沒辦法關掉 Windows 節能節流：', out.trim() || err.replace(/#< CLIXML|<[^>]+>/g, ' ').trim().slice(0, 200) || code);
      else if (process.env.UNTHROTTLE_DEBUG) console.log('節流設定：', out.trim().replace(/\s+/g, ' '));
      resolve(ok);
    });

  });
}
