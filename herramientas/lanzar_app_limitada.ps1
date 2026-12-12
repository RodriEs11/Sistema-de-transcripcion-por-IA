<#
.SYNOPSIS
Lanza la app del trabajo (Transcripcion.exe + WebView2) dentro de un Job Object de Windows
con límites reales de CPU, núcleos y memoria RAM para simular PCs de bajos recursos (ej. 4 núcleos / 4 GB RAM).

.DESCRIPTION
No modifica el ejecutable ni los archivos de producción. Aplica los límites a Transcripcion.exe
y a todos sus procesos hijos (msedgewebview2.exe) desde el arranque (CREATE_SUSPENDED).

.EXAMPLE
powershell -NoProfile -ExecutionPolicy Bypass -File herramientas/lanzar_app_limitada.ps1

.EXAMPLE
powershell -NoProfile -ExecutionPolicy Bypass -File herramientas/lanzar_app_limitada.ps1 -Nucleos 4 -VelocidadCpuPorc 35 -RamMB 900
#>
[CmdletBinding()]
param(
    [string]$Ejecutable = "",
    [ValidateRange(1, 64)]
    [int]$Nucleos = 4,
    [ValidateRange(1, 100)]
    [int]$VelocidadCpuPorc = 40,
    [ValidateRange(0, 100)]
    [int]$CpuPorcTotal = 0,
    [ValidateRange(256, 16384)]
    [int]$RamMB = 1024,
    [ValidateRange(64, 4096)]
    [int]$HeapJsMB = 256,
    [switch]$ConGpu,
    [string]$Argumentos = ""
)

$ErrorActionPreference = "Stop"

$raiz = Split-Path -Parent $PSScriptRoot
if ([string]::IsNullOrWhiteSpace($Ejecutable)) {
    $Ejecutable = Join-Path $raiz "cliente\Transcripcion.exe"
}
$Ejecutable = [System.IO.Path]::GetFullPath($Ejecutable)
if (-not (Test-Path -LiteralPath $Ejecutable)) {
    Write-Error "No encuentro el ejecutable: $Ejecutable`nCompilalo primero con: powershell -NoProfile -ExecutionPolicy Bypass -File cliente_codigo/compilar.ps1"
    exit 1
}

$totalNucleos = [Environment]::ProcessorCount
$nucleosEfectivos = [Math]::Min($Nucleos, $totalNucleos)
if ($CpuPorcTotal -gt 0) {
    $cpuRate = [Math]::Min(10000, [Math]::Max(100, $CpuPorcTotal * 100))
} else {
    # CpuRate en Windows se mide sobre el total de hilos del equipo (10000 = 100 %).
    # Se escala por (nucleosEfectivos / totalNucleos) * VelocidadCpuPorc para que los
    # núcleos asignados rindan como una PC de oficina y no al 100 % de un CPU moderno.
    $porcTotal = ($nucleosEfectivos / [double]$totalNucleos) * [double]$VelocidadCpuPorc
    $cpuRate = [int][Math]::Round($porcTotal * 100.0)
    $cpuRate = [Math]::Min(10000, [Math]::Max(100, $cpuRate))
}
$cpuTotalMostrar = [Math]::Round($cpuRate / 100.0, 1)

$codigoJob = @"
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;

public static class LanzadorJobLimitado
{
    private const int JobObjectExtendedLimitInformation = 9;
    private const int JobObjectCpuRateControlInformation = 15;

    private const uint JOB_OBJECT_LIMIT_AFFINITY = 0x00000010;
    private const uint JOB_OBJECT_LIMIT_PRIORITY_CLASS = 0x00000020;
    private const uint JOB_OBJECT_LIMIT_JOB_MEMORY = 0x00000200;
    private const uint JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x00002000;

    private const uint BELOW_NORMAL_PRIORITY_CLASS = 0x00004000;

    private const uint JOB_OBJECT_CPU_RATE_CONTROL_ENABLE = 0x00000001;
    private const uint JOB_OBJECT_CPU_RATE_CONTROL_HARD_CAP = 0x00000004;

    private const uint CREATE_SUSPENDED = 0x00000004;
    private const uint INFINITE = 0xFFFFFFFF;

    [StructLayout(LayoutKind.Sequential)]
    private struct JOBOBJECT_BASIC_LIMIT_INFORMATION
    {
        public long PerProcessUserTimeLimit;
        public long PerJobUserTimeLimit;
        public uint LimitFlags;
        public UIntPtr MinimumWorkingSetSize;
        public UIntPtr MaximumWorkingSetSize;
        public uint ActiveProcessLimit;
        public UIntPtr Affinity;
        public uint PriorityClass;
        public uint SchedulingClass;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct IO_COUNTERS
    {
        public ulong ReadOperationCount;
        public ulong WriteOperationCount;
        public ulong OtherOperationCount;
        public ulong ReadTransferCount;
        public ulong WriteTransferCount;
        public ulong OtherTransferCount;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION
    {
        public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation;
        public IO_COUNTERS IoInfo;
        public UIntPtr ProcessMemoryLimit;
        public UIntPtr JobMemoryLimit;
        public UIntPtr PeakProcessMemoryUsed;
        public UIntPtr PeakJobMemoryUsed;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct JOBOBJECT_CPU_RATE_CONTROL_INFORMATION
    {
        public uint ControlFlags;
        public uint CpuRate;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct STARTUPINFO
    {
        public int cb;
        public string lpReserved;
        public string lpDesktop;
        public string lpTitle;
        public int dwX;
        public int dwY;
        public int dwXSize;
        public int dwYSize;
        public int dwXCountChars;
        public int dwYCountChars;
        public int dwFillAttribute;
        public int dwFlags;
        public short wShowWindow;
        public short cbReserved2;
        public IntPtr lpReserved2;
        public IntPtr hStdInput;
        public IntPtr hStdOutput;
        public IntPtr hStdError;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct PROCESS_INFORMATION
    {
        public IntPtr hProcess;
        public IntPtr hThread;
        public uint dwProcessId;
        public uint dwThreadId;
    }

    public sealed class Resultado
    {
        public int CodigoSalida;
        public ulong PicoMemoriaBytes;
        public ulong MascaraAfinidad;
        public uint CpuRateAplicado;
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr CreateJobObject(IntPtr lpJobAttributes, string lpName);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool SetInformationJobObject(
        IntPtr hJob,
        int jobObjectInfoClass,
        IntPtr lpJobObjectInfo,
        uint cbJobObjectInfoLength);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool QueryInformationJobObject(
        IntPtr hJob,
        int jobObjectInfoClass,
        IntPtr lpJobObjectInfo,
        uint cbJobObjectInfoLength,
        out uint lpReturnLength);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool AssignProcessToJobObject(IntPtr hJob, IntPtr hProcess);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool CreateProcess(
        string lpApplicationName,
        StringBuilder lpCommandLine,
        IntPtr lpProcessAttributes,
        IntPtr lpThreadAttributes,
        bool bInheritHandles,
        uint dwCreationFlags,
        IntPtr lpEnvironment,
        string lpCurrentDirectory,
        ref STARTUPINFO lpStartupInfo,
        out PROCESS_INFORMATION lpProcessInformation);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern uint ResumeThread(IntPtr hThread);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern uint WaitForSingleObject(IntPtr hHandle, uint dwMilliseconds);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool GetExitCodeProcess(IntPtr hProcess, out uint lpExitCode);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool TerminateProcess(IntPtr hProcess, uint uExitCode);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool CloseHandle(IntPtr hObject);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern IntPtr GetCurrentProcess();

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool GetProcessAffinityMask(
        IntPtr hProcess,
        out UIntPtr lpProcessAffinityMask,
        out UIntPtr lpSystemAffinityMask);

    private static ulong ArmarMascaraAfinidad(int nucleos)
    {
        UIntPtr procMask;
        UIntPtr sysMask;
        if (!GetProcessAffinityMask(GetCurrentProcess(), out procMask, out sysMask))
        {
            throw new Win32Exception(Marshal.GetLastWin32Error(), "No se pudo consultar la afinidad de CPU.");
        }
        ulong disponible = sysMask.ToUInt64();
        ulong resultado = 0;
        int tomados = 0;
        for (int bit = 0; bit < 64 && tomados < nucleos; bit++)
        {
            ulong m = 1UL << bit;
            if ((disponible & m) != 0)
            {
                resultado |= m;
                tomados++;
            }
        }
        return resultado != 0 ? resultado : disponible;
    }

    public static Resultado Ejecutar(
        string rutaExe,
        string argumentos,
        string directorioTrabajo,
        int nucleos,
        uint cpuRate,
        ulong ramMB)
    {
        IntPtr hJob = CreateJobObject(IntPtr.Zero, null);
        if (hJob == IntPtr.Zero)
        {
            throw new Win32Exception(Marshal.GetLastWin32Error(), "CreateJobObject falló.");
        }

        PROCESS_INFORMATION pi = new PROCESS_INFORMATION();
        try
        {
            ulong mascara = ArmarMascaraAfinidad(nucleos);
            var ext = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION();
            ext.BasicLimitInformation.LimitFlags =
                JOB_OBJECT_LIMIT_AFFINITY |
                JOB_OBJECT_LIMIT_PRIORITY_CLASS |
                JOB_OBJECT_LIMIT_JOB_MEMORY |
                JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            ext.BasicLimitInformation.Affinity = new UIntPtr(mascara);
            ext.BasicLimitInformation.PriorityClass = BELOW_NORMAL_PRIORITY_CLASS;
            ext.JobMemoryLimit = new UIntPtr(ramMB * 1024UL * 1024UL);

            int tamExt = Marshal.SizeOf(typeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION));
            IntPtr ptrExt = Marshal.AllocHGlobal(tamExt);
            try
            {
                Marshal.StructureToPtr(ext, ptrExt, false);
                if (!SetInformationJobObject(hJob, JobObjectExtendedLimitInformation, ptrExt, (uint)tamExt))
                {
                    throw new Win32Exception(Marshal.GetLastWin32Error(), "SetInformationJobObject (memoria/afinidad) falló.");
                }
            }
            finally
            {
                Marshal.FreeHGlobal(ptrExt);
            }

            var cpu = new JOBOBJECT_CPU_RATE_CONTROL_INFORMATION();
            cpu.ControlFlags = JOB_OBJECT_CPU_RATE_CONTROL_ENABLE | JOB_OBJECT_CPU_RATE_CONTROL_HARD_CAP;
            cpu.CpuRate = cpuRate;
            int tamCpu = Marshal.SizeOf(typeof(JOBOBJECT_CPU_RATE_CONTROL_INFORMATION));
            IntPtr ptrCpu = Marshal.AllocHGlobal(tamCpu);
            try
            {
                Marshal.StructureToPtr(cpu, ptrCpu, false);
                if (!SetInformationJobObject(hJob, JobObjectCpuRateControlInformation, ptrCpu, (uint)tamCpu))
                {
                    throw new Win32Exception(Marshal.GetLastWin32Error(), "SetInformationJobObject (CPU) falló.");
                }
            }
            finally
            {
                Marshal.FreeHGlobal(ptrCpu);
            }

            var si = new STARTUPINFO();
            si.cb = Marshal.SizeOf(typeof(STARTUPINFO));
            string cmd = string.IsNullOrWhiteSpace(argumentos)
                ? "\"" + rutaExe + "\""
                : "\"" + rutaExe + "\" " + argumentos;
            var cmdBuf = new StringBuilder(cmd);

            if (!CreateProcess(
                    null,
                    cmdBuf,
                    IntPtr.Zero,
                    IntPtr.Zero,
                    false,
                    CREATE_SUSPENDED,
                    IntPtr.Zero,
                    directorioTrabajo,
                    ref si,
                    out pi))
            {
                throw new Win32Exception(Marshal.GetLastWin32Error(), "CreateProcess falló.");
            }

            if (!AssignProcessToJobObject(hJob, pi.hProcess))
            {
                int err = Marshal.GetLastWin32Error();
                TerminateProcess(pi.hProcess, 1);
                throw new Win32Exception(err, "AssignProcessToJobObject falló.");
            }

            if (ResumeThread(pi.hThread) == unchecked((uint)-1))
            {
                int err = Marshal.GetLastWin32Error();
                TerminateProcess(pi.hProcess, 1);
                throw new Win32Exception(err, "ResumeThread falló.");
            }

            WaitForSingleObject(pi.hProcess, INFINITE);

            uint exitCode = 0;
            GetExitCodeProcess(pi.hProcess, out exitCode);

            ulong picoMem = 0;
            IntPtr ptrQuery = Marshal.AllocHGlobal(tamExt);
            try
            {
                uint retLen;
                if (QueryInformationJobObject(hJob, JobObjectExtendedLimitInformation, ptrQuery, (uint)tamExt, out retLen))
                {
                    var q = (JOBOBJECT_EXTENDED_LIMIT_INFORMATION)Marshal.PtrToStructure(
                        ptrQuery,
                        typeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION));
                    picoMem = q.PeakJobMemoryUsed.ToUInt64();
                }
            }
            finally
            {
                Marshal.FreeHGlobal(ptrQuery);
            }

            return new Resultado
            {
                CodigoSalida = unchecked((int)exitCode),
                PicoMemoriaBytes = picoMem,
                MascaraAfinidad = mascara,
                CpuRateAplicado = cpuRate
            };
        }
        finally
        {
            if (pi.hThread != IntPtr.Zero) CloseHandle(pi.hThread);
            if (pi.hProcess != IntPtr.Zero) CloseHandle(pi.hProcess);
            CloseHandle(hJob);
        }
    }
}
"@

if (-not ("LanzadorJobLimitado" -as [type])) {
    Add-Type -TypeDefinition $codigoJob -Language CSharp
}

$flagsWv = @("--js-flags=--max-old-space-size=$HeapJsMB")
if (-not $ConGpu) {
    $flagsWv += "--disable-gpu"
}
$wvAnterior = $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS
$wvNuevo = ($flagsWv -join " ")
if (-not [string]::IsNullOrWhiteSpace($wvAnterior)) {
    $wvNuevo = "$wvAnterior $wvNuevo"
}

$carpetaExe = Split-Path -Parent $Ejecutable
Write-Host "============================================================" -ForegroundColor Cyan
Write-Host "  APP DE PRUEBAS CON LÍMITES DE RECURSOS (PC 4 núcleos/4 GB)" -ForegroundColor Cyan
Write-Host "  Ejecutable : $Ejecutable"
Write-Host "  Núcleos    : $nucleosEfectivos de $totalNucleos hilos lógicos (prioridad BelowNormal)"
Write-Host "  Tope CPU   : $cpuTotalMostrar % del equipo (CpuRate=$cpuRate)"
Write-Host "  Tope RAM   : $RamMB MB totales (app + WebView2) · Heap JS: $HeapJsMB MB"
Write-Host "  GPU WebView: $(if ($ConGpu) { 'activada' } else { 'desactivada (--disable-gpu)' })"
Write-Host "  Cerrá la app para ver el pico de RAM usado. Ctrl+C detiene todo el árbol."
Write-Host "============================================================" -ForegroundColor Cyan

$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = $wvNuevo
try {
    $res = [LanzadorJobLimitado]::Ejecutar(
        $Ejecutable,
        $Argumentos,
        $carpetaExe,
        $nucleosEfectivos,
        [uint32]$cpuRate,
        [uint64]$RamMB
    )
    $picoMB = [Math]::Round($res.PicoMemoriaBytes / 1MB, 1)
    Write-Host ""
    Write-Host "App cerrada (código $($res.CodigoSalida)). Pico de RAM del árbol completo: $picoMB MB / $RamMB MB." -ForegroundColor Green
    exit $res.CodigoSalida
} finally {
    if ($null -eq $wvAnterior) {
        Remove-Item Env:\WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS -ErrorAction SilentlyContinue
    } else {
        $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = $wvAnterior
    }
}
