(() => {
    const SMOOTHING = 0.08;
    const SMOOTHING_CRISP = 0.20;
    const MAX_SPARK_POINTS = 24;

    const state = {
        isActive: false,
        isPortuguese: detectPortuguese(),
        hasTelemetry: false,
        isOffline: false,

        cpuCores: 8,
        cpuThreads: 16,
        cpuMaxTempC: 80,
        memoryTotalGb: 16,
        gpuCuActive: 40,
        gpuShaders: 2560,
        cpuTargetFreqMhz: 3500,
        gpuMaxFreqMhz: 1850,
        vramHotspotChip: null,
        kernelRelease: '',

        ocCpuFreqSet: false,
        ocCpuTempSet: false,
        ocGpuFreqSet: false,

        raw: {
            cpuDieTemp: null,
            gpuDieTemp: null,
            vramHotspotTemp: null,
            vrmTemp: null,
            cpuFreqMhz: null,
            gpuSclkMhz: null,
            cpuUsagePct: null,
            gpuBusyPct: null,
            totalPowerW: null,
            fanRpm: null,
            vin12v: null,
            cpuVin: null,
            cpuVout: null,
            cpuIout: null,
            cpuPout: null,
            cpuVrmTemp: null,
            gpuVin: null,
            gpuVout: null,
            gpuIout: null,
            gpuPout: null,
            gpuVrmTemp: null,
        },

        smooth: {},
        cpuFreqHistory: [],
        gpuFreqHistory: [],
        lastCanvas: new WeakMap(),
    };

    const dom = {};

    function cacheDom() {
        const ids = [
            'mhud-kernel-badge', 'mhud-status-pill', 'mhud-status-text',
            'mhud-gauge-cpu', 'mhud-canvas-cpu', 'mhud-cpu-temp-val', 'mhud-cpu-center-sub', 'mhud-cpu-gauge-title', 'mhud-cpu-gauge-sub',
            'mhud-gauge-gpu', 'mhud-canvas-gpu', 'mhud-gpu-temp-val', 'mhud-gpu-center-sub', 'mhud-gpu-gauge-title', 'mhud-gpu-gauge-sub',
            'mhud-canvas-vram', 'mhud-vram-temp-val', 'mhud-vram-gauge-sub',
            'mhud-cpu-proc-card', 'mhud-cpu-freq-label', 'mhud-cpu-freq-val', 'mhud-cpu-freq-max', 'mhud-cpu-spark-canvas', 'mhud-cpu-load-badge',
            'mhud-gpu-proc-card', 'mhud-gpu-freq-label', 'mhud-gpu-freq-val', 'mhud-gpu-freq-max', 'mhud-gpu-spark-canvas', 'mhud-gpu-load-badge',
            'mhud-vrm-section-title', 'mhud-rail-12v-label', 'mhud-rail-12v-val',
            'mhud-cpu-vrm-temp-top', 'mhud-cpu-vout', 'mhud-cpu-cur-label', 'mhud-cpu-iout', 'mhud-cpu-pwr-label', 'mhud-cpu-pout', 'mhud-cpu-vin-label', 'mhud-cpu-vin', 'mhud-cpu-mos-label', 'mhud-cpu-mos-temp',
            'mhud-gpu-vrm-temp-top', 'mhud-gpu-vout', 'mhud-gpu-cur-label', 'mhud-gpu-iout', 'mhud-gpu-pwr-label', 'mhud-gpu-pout', 'mhud-gpu-vin-label', 'mhud-gpu-vin', 'mhud-gpu-mos-label', 'mhud-gpu-mos-temp',
            'mhud-footer-power-label', 'mhud-footer-power-val', 'mhud-footer-vrm-val', 'mhud-footer-fan-val', 'mhud-lang-toggle',
        ];
        for (const id of ids) {
            dom[id] = typeof document !== 'undefined' ? document.getElementById(id) : null;
        }
    }

    function detectPortuguese() {
        try {
            const saved = localStorage.getItem('bc250_hud_lang');
            if (saved === 'pt') return true;
            if (saved === 'en') return false;
        } catch (_) {}
        const lang = (typeof navigator !== 'undefined' && navigator.language ? navigator.language : '').toLowerCase();
        return lang.startsWith('pt');
    }

    function validNonNeg(v) {
        return typeof v === 'number' && Number.isFinite(v) && v >= 0;
    }

    function validFinite(v) {
        return typeof v === 'number' && Number.isFinite(v);
    }

    function setText(el, text) {
        if (el && el.textContent !== text) {
            el.textContent = text;
        }
    }

    function toggleClass(el, cls, active) {
        if (el) {
            el.classList.toggle(cls, Boolean(active));
        }
    }

    function formatKernelBadge(kernelRelease) {
        if (!kernelRelease) return 'CACHYOS · LIVE';
        const rel = kernelRelease.toLowerCase();
        let ver = kernelRelease.split('-')[0];
        if (kernelRelease.includes('-rc')) {
            const m = kernelRelease.match(/-rc\d+/i);
            if (m) ver += m[0];
        }
        let flavor = 'KERNEL';
        if (rel.includes('cachyos')) {
            if (rel.includes('rc-bc250') || rel.includes('rc')) flavor = 'CACHYOS RC';
            else if (rel.includes('bore')) flavor = 'CACHYOS BORE';
            else if (rel.includes('lto')) flavor = 'CACHYOS LTO';
            else if (rel.includes('sched-ext') || rel.includes('scx')) flavor = 'CACHYOS SCX';
            else flavor = 'CACHYOS';
        } else if (rel.includes('zen')) {
            flavor = 'ZEN';
        } else if (rel.includes('arch')) {
            flavor = 'ARCH';
        }
        return `${flavor} · ${ver}`;
    }

    function smoothVal(key, target, factor, eps) {
        if (target === null || target === undefined || !Number.isFinite(target)) {
            delete state.smooth[key];
            return { value: null, animating: false };
        }
        const current = state.smooth[key];
        if (current === undefined) {
            state.smooth[key] = target;
            return { value: target, animating: false };
        }
        const diff = target - current;
        if (Math.abs(diff) < eps) {
            state.smooth[key] = target;
            return { value: target, animating: false };
        }
        const next = current + diff * factor;
        state.smooth[key] = next;
        return { value: next, animating: true };
    }

    function drawGauge(canvas, value, strokeColor, isOverclock, force) {
        if (!canvas) return;
        const dpr = window.devicePixelRatio || 1;
        const cssSize = canvas.clientWidth || 86;
        const targetPx = Math.round(cssSize * dpr);
        const prev = state.lastCanvas.get(canvas);
        const valKey = value === null ? null : Math.round(value * 100) / 100;

        if (!force && prev && prev.px === targetPx && prev.val === valKey && prev.color === strokeColor && prev.oc === isOverclock) {
            return;
        }
        state.lastCanvas.set(canvas, { px: targetPx, val: valKey, color: strokeColor, oc: isOverclock });

        if (canvas.width !== targetPx || canvas.height !== targetPx) {
            canvas.width = targetPx;
            canvas.height = targetPx;
        }

        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        ctx.save();
        ctx.scale(dpr, dpr);
        ctx.clearRect(0, 0, cssSize, cssSize);

        const cx = cssSize / 2;
        const cy = cssSize / 2;
        const r = cssSize * 0.34;
        const lw = Math.max(3.5, cssSize * 0.048);

        // Background track
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
        ctx.lineWidth = lw;
        ctx.stroke();

        if (value !== null && Number.isFinite(value)) {
            const frac = Math.min(1.0, Math.max(0.0, (value - 20) / 70));
            const start = -Math.PI / 2;
            const end = start + frac * Math.PI * 2;

            ctx.shadowColor = strokeColor;
            ctx.shadowBlur = isOverclock ? 7 : 6;
            ctx.beginPath();
            ctx.arc(cx, cy, r, start, end);
            ctx.strokeStyle = strokeColor;
            ctx.lineWidth = isOverclock ? lw + 0.5 : lw;
            ctx.lineCap = 'round';
            ctx.stroke();

            ctx.shadowBlur = 0;
            ctx.beginPath();
            ctx.arc(cx, cy, r, start, end);
            ctx.strokeStyle = strokeColor;
            ctx.lineWidth = lw;
            ctx.lineCap = 'round';
            ctx.stroke();
        }

        ctx.restore();
    }

    function drawSparkline(canvas, history, minVal, maxVal, strokeColor, fillColor, force) {
        if (!canvas) return;
        const dpr = window.devicePixelRatio || 1;
        const w = canvas.clientWidth || 200;
        const h = canvas.clientHeight || 18;
        const targetW = Math.round(w * dpr);
        const targetH = Math.round(h * dpr);
        const lastVal = history.length ? history[history.length - 1] : null;
        const prev = state.lastCanvas.get(canvas);

        if (!force && prev && prev.w === targetW && prev.h === targetH && prev.len === history.length && prev.last === lastVal && prev.max === maxVal && prev.color === strokeColor) {
            return;
        }
        state.lastCanvas.set(canvas, { w: targetW, h: targetH, len: history.length, last: lastVal, max: maxVal, color: strokeColor });

        if (canvas.width !== targetW || canvas.height !== targetH) {
            canvas.width = targetW;
            canvas.height = targetH;
        }

        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        ctx.save();
        ctx.scale(dpr, dpr);
        ctx.clearRect(0, 0, w, h);

        if (!history || history.length < 2) {
            ctx.restore();
            return;
        }

        const step = w / (history.length - 1);
        const denom = Math.max(1, maxVal - minVal);
        const pointY = (val) => h - Math.min(h - 2, Math.max(2, ((val - minVal) / denom) * (h - 4) + 2));

        ctx.beginPath();
        ctx.moveTo(0, pointY(history[0]));
        for (let i = 1; i < history.length; i++) {
            const xi = i * step;
            const yi = pointY(history[i]);
            const prevXi = (i - 1) * step;
            const prevYi = pointY(history[i - 1]);
            ctx.bezierCurveTo((prevXi + xi) / 2, prevYi, (prevXi + xi) / 2, yi, xi, yi);
        }
        ctx.lineTo(w, h);
        ctx.lineTo(0, h);
        ctx.closePath();
        ctx.fillStyle = fillColor;
        ctx.fill();

        ctx.beginPath();
        ctx.moveTo(0, pointY(history[0]));
        for (let j = 1; j < history.length; j++) {
            const xj = j * step;
            const yj = pointY(history[j]);
            const prevXj = (j - 1) * step;
            const prevYj = pointY(history[j - 1]);
            ctx.bezierCurveTo((prevXj + xj) / 2, prevYj, (prevXj + xj) / 2, yj, xj, yj);
        }
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = 1.6;
        ctx.stroke();

        ctx.restore();
    }

    function applyLanguageTexts() {
        const pt = state.isPortuguese;
        setText(dom['mhud-vrm-section-title'], pt ? 'ALIMENTAÇÃO & TELEMETRIA VRM' : 'POWER DELIVERY & VRM TELEMETRY');
        setText(dom['mhud-rail-12v-label'], pt ? 'RAIL 12V: ' : '12V RAIL: ');
        setText(dom['mhud-cpu-cur-label'], pt ? 'Corrente' : 'Current');
        setText(dom['mhud-gpu-cur-label'], pt ? 'Corrente' : 'Current');
        setText(dom['mhud-cpu-pwr-label'], pt ? 'Potência' : 'Power');
        setText(dom['mhud-gpu-pwr-label'], pt ? 'Potência' : 'Power');
        setText(dom['mhud-cpu-vin-label'], pt ? 'Entrada Vin' : 'Input Vin');
        setText(dom['mhud-gpu-vin-label'], pt ? 'Entrada Vin' : 'Input Vin');
        setText(dom['mhud-cpu-mos-label'], pt ? 'Temp MOSFET' : 'MOSFET Temp');
        setText(dom['mhud-gpu-mos-label'], pt ? 'Temp MOSFET' : 'MOSFET Temp');
        setText(dom['mhud-footer-power-label'], pt ? 'POTÊNCIA' : 'POWER');
    }

    function renderFrame(force = false) {
        if (!state.isActive) return false;
        if (typeof document !== 'undefined' && document.hidden) return false;

        const r = state.raw;
        let animating = false;

        const step = (key, val, factor, eps) => {
            const res = smoothVal(key, val, factor, eps);
            if (res.animating) animating = true;
            return res.value;
        };

        const cpuDie = step('cpuDie', r.cpuDieTemp, SMOOTHING_CRISP, 0.005);
        const gpuDie = step('gpuDie', r.gpuDieTemp, SMOOTHING_CRISP, 0.005);
        const vramHotspot = step('vramHotspot', r.vramHotspotTemp, SMOOTHING_CRISP, 0.005);
        const vrmTemp = step('vrmTemp', r.vrmTemp, SMOOTHING_CRISP, 0.005);

        const cpuFreq = step('cpuFreq', r.cpuFreqMhz, SMOOTHING, 0.05);
        const gpuSclk = step('gpuSclk', r.gpuSclkMhz, SMOOTHING, 0.05);
        const cpuLoad = step('cpuLoad', r.cpuUsagePct, SMOOTHING_CRISP, 0.05);
        const gpuLoad = step('gpuLoad', r.gpuBusyPct, SMOOTHING_CRISP, 0.05);

        const totalPower = step('totalPower', r.totalPowerW, SMOOTHING, 0.05);
        const fanRpm = step('fanRpm', r.fanRpm, SMOOTHING_CRISP, 0.5);
        const vin12v = step('vin12v', r.vin12v, SMOOTHING, 0.002);

        const cpuVin = step('cpuVin', r.cpuVin, SMOOTHING, 0.002);
        const cpuVout = step('cpuVout', r.cpuVout, SMOOTHING, 0.0005);
        const cpuIout = step('cpuIout', r.cpuIout, SMOOTHING, 0.02);
        const cpuPout = step('cpuPout', r.cpuPout, SMOOTHING, 0.02);
        const cpuVrmTemp = step('cpuVrmTemp', r.cpuVrmTemp, SMOOTHING_CRISP, 0.02);

        const gpuVin = step('gpuVin', r.gpuVin, SMOOTHING, 0.002);
        const gpuVout = step('gpuVout', r.gpuVout, SMOOTHING, 0.0005);
        const gpuIout = step('gpuIout', r.gpuIout, SMOOTHING, 0.02);
        const gpuPout = step('gpuPout', r.gpuPout, SMOOTHING, 0.02);
        const gpuVrmTemp = step('gpuVrmTemp', r.gpuVrmTemp, SMOOTHING_CRISP, 0.02);

        const isCpuOc = cpuFreq !== null && cpuFreq >= 3500;
        const isGpuOc = gpuSclk !== null && gpuSclk >= 1500;
        const anyOc = isCpuOc || isGpuOc;
        const pt = state.isPortuguese;

        // Status pill
        toggleClass(dom['mhud-status-pill'], 'is-offline', state.isOffline);
        toggleClass(dom['mhud-status-pill'], 'is-oc', !state.isOffline && anyOc);
        if (state.isOffline) {
            setText(dom['mhud-status-text'], 'OFFLINE');
        } else if (!state.hasTelemetry) {
            setText(dom['mhud-status-text'], `${state.gpuCuActive} CUs · WAIT`);
        } else {
            setText(dom['mhud-status-text'], anyOc ? 'OC ACTIVE' : `${state.gpuCuActive} ${pt ? 'CUs ATIVAS' : 'CUs ACTIVE'}`);
        }

        // Gauges
        toggleClass(dom['mhud-gauge-cpu'], 'is-oc', isCpuOc);
        setText(dom['mhud-cpu-temp-val'], cpuDie !== null ? cpuDie.toFixed(1) : '--.-');
        setText(dom['mhud-cpu-center-sub'], isCpuOc ? 'BOOST' : 'CPU DIE');
        setText(dom['mhud-cpu-gauge-title'], isCpuOc ? 'CPU OVERCLOCK' : 'CPU ZEN 2');
        setText(
            dom['mhud-cpu-gauge-sub'],
            isCpuOc ? `${Math.round(cpuFreq)} MHz BOOST` : `${state.cpuCores}c / ${state.cpuThreads}t · ${state.cpuMaxTempC}°C`
        );
        drawGauge(dom['mhud-canvas-cpu'], cpuDie, isCpuOc ? '#ff4500' : '#38bdf8', isCpuOc, force);

        toggleClass(dom['mhud-gauge-gpu'], 'is-oc', isGpuOc);
        setText(dom['mhud-gpu-temp-val'], gpuDie !== null ? gpuDie.toFixed(1) : '--.-');
        setText(dom['mhud-gpu-center-sub'], isGpuOc ? 'BOOST' : 'GPU DIE');
        setText(dom['mhud-gpu-gauge-title'], isGpuOc ? 'GPU OVERCLOCK' : 'GPU RDNA2');
        setText(
            dom['mhud-gpu-gauge-sub'],
            isGpuOc ? `${Math.round(gpuSclk)} MHz BOOST` : `${state.gpuCuActive} CUs · ${state.gpuShaders} SH`
        );
        drawGauge(dom['mhud-canvas-gpu'], gpuDie, isGpuOc ? '#ff3300' : '#00f0a8', isGpuOc, force);

        setText(dom['mhud-vram-temp-val'], vramHotspot !== null ? vramHotspot.toFixed(1) : '--.-');
        const chipLabel = state.vramHotspotChip !== null ? `Chip #${state.vramHotspotChip}` : 'Chip --';
        setText(dom['mhud-vram-gauge-sub'], `${chipLabel} · ${state.memoryTotalGb}GB`);
        drawGauge(dom['mhud-canvas-vram'], vramHotspot, '#f59e0b', false, force);

        // Processing cards
        toggleClass(dom['mhud-cpu-proc-card'], 'is-oc', isCpuOc);
        setText(
            dom['mhud-cpu-freq-label'],
            isCpuOc ? 'CPU Zen 2 (Overclock)' : (pt ? 'Frequência CPU Zen 2' : 'CPU Zen 2 Frequency')
        );
        setText(dom['mhud-cpu-freq-val'], cpuFreq !== null ? String(Math.round(cpuFreq)) : '----');
        setText(dom['mhud-cpu-freq-max'], `/ ${state.cpuTargetFreqMhz} MHz`);
        setText(
            dom['mhud-cpu-load-badge'],
            `${cpuLoad !== null ? Math.round(cpuLoad) : '--'}${pt ? '% CARGA' : '% LOAD'}`
        );
        drawSparkline(
            dom['mhud-cpu-spark-canvas'],
            state.cpuFreqHistory,
            400,
            state.cpuTargetFreqMhz || 3500,
            isCpuOc ? '#ff4500' : '#38bdf8',
            isCpuOc ? 'rgba(255, 69, 0, 0.22)' : 'rgba(56, 189, 248, 0.16)',
            force
        );

        toggleClass(dom['mhud-gpu-proc-card'], 'is-oc', isGpuOc);
        setText(
            dom['mhud-gpu-freq-label'],
            isGpuOc ? 'GPU Oberon (Overclock)' : (pt ? 'Frequência GPU Oberon' : 'GPU Oberon Frequency')
        );
        setText(dom['mhud-gpu-freq-val'], gpuSclk !== null ? String(Math.round(gpuSclk)) : '----');
        setText(dom['mhud-gpu-freq-max'], `/ ${state.gpuMaxFreqMhz} MHz`);
        setText(
            dom['mhud-gpu-load-badge'],
            `${gpuLoad !== null ? Math.round(gpuLoad) : '--'}${pt ? '% CARGA' : '% LOAD'}`
        );
        drawSparkline(
            dom['mhud-gpu-spark-canvas'],
            state.gpuFreqHistory,
            300,
            state.gpuMaxFreqMhz || 1850,
            isGpuOc ? '#ff3300' : '#00f0a8',
            isGpuOc ? 'rgba(255, 51, 0, 0.22)' : 'rgba(0, 240, 168, 0.16)',
            force
        );

        // VRM
        setText(dom['mhud-rail-12v-val'], vin12v !== null ? `${vin12v.toFixed(2)}V` : '--.--V');

        setText(dom['mhud-cpu-vrm-temp-top'], cpuVrmTemp !== null ? `${cpuVrmTemp.toFixed(1)}°C` : '--.-°C');
        setText(dom['mhud-cpu-vout'], cpuVout !== null ? `${cpuVout.toFixed(3)} V` : '-.--- V');
        setText(dom['mhud-cpu-iout'], cpuIout !== null ? `${cpuIout.toFixed(1)} A` : '--.- A');
        setText(dom['mhud-cpu-pout'], cpuPout !== null ? `${cpuPout.toFixed(1)} W` : '--.- W');
        setText(dom['mhud-cpu-vin'], cpuVin !== null ? `${cpuVin.toFixed(2)} V` : '--.-- V');
        setText(dom['mhud-cpu-mos-temp'], cpuVrmTemp !== null ? `${cpuVrmTemp.toFixed(1)} °C` : '--.- °C');

        setText(dom['mhud-gpu-vrm-temp-top'], gpuVrmTemp !== null ? `${gpuVrmTemp.toFixed(1)}°C` : '--.-°C');
        setText(dom['mhud-gpu-vout'], gpuVout !== null ? `${gpuVout.toFixed(3)} V` : '-.--- V');
        setText(dom['mhud-gpu-iout'], gpuIout !== null ? `${gpuIout.toFixed(1)} A` : '--.- A');
        setText(dom['mhud-gpu-pout'], gpuPout !== null ? `${gpuPout.toFixed(1)} W` : '--.- W');
        setText(dom['mhud-gpu-vin'], gpuVin !== null ? `${gpuVin.toFixed(2)} V` : '--.-- V');
        setText(dom['mhud-gpu-mos-temp'], gpuVrmTemp !== null ? `${gpuVrmTemp.toFixed(1)} °C` : '--.- °C');

        // Footer
        setText(dom['mhud-footer-power-val'], totalPower !== null ? `${Math.round(totalPower)}W SMU` : '--W SMU');
        setText(dom['mhud-footer-vrm-val'], vrmTemp !== null ? `${vrmTemp.toFixed(1)}°C` : '--.-°C');
        setText(dom['mhud-footer-fan-val'], fanRpm !== null ? `${Math.round(fanRpm)} RPM` : '---- RPM');

        return animating;
    }

    function onTelemetry(data) {
        if (!data || typeof data !== 'object') return;
        state.isOffline = false;
        state.hasTelemetry = true;
        const r = state.raw;

        const sw = data.software;
        if (sw && typeof sw === 'object') {
            r.cpuDieTemp = validNonNeg(sw.cpu_temp_c) ? sw.cpu_temp_c : null;
            if (validNonNeg(sw.cpu_freq_mhz)) {
                r.cpuFreqMhz = sw.cpu_freq_mhz;
                state.cpuFreqHistory.push(sw.cpu_freq_mhz);
                if (state.cpuFreqHistory.length > MAX_SPARK_POINTS) state.cpuFreqHistory.shift();
            } else {
                r.cpuFreqMhz = null;
            }
            r.cpuUsagePct = validNonNeg(sw.cpu_usage_pct) ? sw.cpu_usage_pct : null;
            r.gpuDieTemp = validNonNeg(sw.gpu_temp_c) ? sw.gpu_temp_c : null;
            if (validNonNeg(sw.gpu_sclk_mhz)) {
                r.gpuSclkMhz = sw.gpu_sclk_mhz;
                state.gpuFreqHistory.push(sw.gpu_sclk_mhz);
                if (state.gpuFreqHistory.length > MAX_SPARK_POINTS) state.gpuFreqHistory.shift();
            } else {
                r.gpuSclkMhz = null;
            }
            r.gpuBusyPct = validNonNeg(sw.gpu_busy_pct) ? sw.gpu_busy_pct : null;
        } else {
            r.cpuDieTemp = null;
            r.cpuFreqMhz = null;
            r.cpuUsagePct = null;
            r.gpuDieTemp = null;
            r.gpuSclkMhz = null;
            r.gpuBusyPct = null;
        }

        const hw = data.hardware;
        if (hw && typeof hw === 'object') {
            if (hw.cpu && typeof hw.cpu === 'object' && hw.cpu.valid !== false) {
                r.cpuVout = validNonNeg(hw.cpu.vout) ? hw.cpu.vout : null;
                r.cpuIout = validNonNeg(hw.cpu.iout) ? hw.cpu.iout : null;
                r.cpuPout = validNonNeg(hw.cpu.pout) ? hw.cpu.pout : null;
                r.cpuVin = validNonNeg(hw.cpu.vin) ? hw.cpu.vin : null;
                r.cpuVrmTemp = validFinite(hw.cpu.temp) && hw.cpu.temp >= -40 ? hw.cpu.temp : null;
            } else {
                r.cpuVout = null;
                r.cpuIout = null;
                r.cpuPout = null;
                r.cpuVin = null;
                r.cpuVrmTemp = null;
            }

            if (hw.gpu && typeof hw.gpu === 'object' && hw.gpu.valid !== false) {
                r.gpuVout = validNonNeg(hw.gpu.vout) ? hw.gpu.vout : null;
                r.gpuIout = validNonNeg(hw.gpu.iout) ? hw.gpu.iout : null;
                r.gpuPout = validNonNeg(hw.gpu.pout) ? hw.gpu.pout : null;
                r.gpuVin = validNonNeg(hw.gpu.vin) ? hw.gpu.vin : null;
                r.gpuVrmTemp = validFinite(hw.gpu.temp) && hw.gpu.temp >= -40 ? hw.gpu.temp : null;
            } else {
                r.gpuVout = null;
                r.gpuIout = null;
                r.gpuPout = null;
                r.gpuVin = null;
                r.gpuVrmTemp = null;
            }

            r.vin12v = r.cpuVin !== null ? r.cpuVin : r.gpuVin;
            if (r.cpuVrmTemp !== null && r.gpuVrmTemp !== null) {
                r.vrmTemp = Math.max(r.cpuVrmTemp, r.gpuVrmTemp);
            } else {
                r.vrmTemp = r.cpuVrmTemp !== null ? r.cpuVrmTemp : r.gpuVrmTemp;
            }
        } else {
            r.cpuVout = r.cpuIout = r.cpuPout = r.cpuVin = r.cpuVrmTemp = null;
            r.gpuVout = r.gpuIout = r.gpuPout = r.gpuVin = r.gpuVrmTemp = null;
            r.vin12v = null;
            r.vrmTemp = null;
        }

        // Total power independent of data.hardware presence
        if (sw && validNonNeg(sw.gpu_ppt_w) && sw.gpu_ppt_w > 0) {
            r.totalPowerW = sw.gpu_ppt_w;
        } else if (hw && hw.total_power_valid !== false && validNonNeg(hw.total_power) && hw.total_power > 0) {
            r.totalPowerW = hw.total_power;
        } else {
            r.totalPowerW = null;
        }

        if (data.cooling && validNonNeg(data.cooling.fan_rpm)) {
            r.fanRpm = data.cooling.fan_rpm;
        } else {
            r.fanRpm = null;
        }

        if (data.memory && data.memory.valid !== false && validFinite(data.memory.hotspot_c)) {
            r.vramHotspotTemp = data.memory.hotspot_c;
            state.vramHotspotChip = validNonNeg(data.memory.hotspot_chip) ? data.memory.hotspot_chip : null;
        } else {
            r.vramHotspotTemp = null;
            state.vramHotspotChip = null;
        }
    }

    function onTelemetryError() {
        state.isOffline = true;
    }

    function onOverclock(data) {
        if (!data || typeof data !== 'object') return;
        if (data.cpu) {
            if (typeof data.cpu.target_freq_mhz === 'number' && data.cpu.target_freq_mhz > 0) {
                state.cpuTargetFreqMhz = data.cpu.target_freq_mhz;
                state.ocCpuFreqSet = true;
            }
            if (typeof data.cpu.max_temp_c === 'number' && data.cpu.max_temp_c > 0) {
                state.cpuMaxTempC = data.cpu.max_temp_c;
                state.ocCpuTempSet = true;
            }
        }
        if (data.gpu && typeof data.gpu.max_freq_mhz === 'number' && data.gpu.max_freq_mhz > 0) {
            state.gpuMaxFreqMhz = data.gpu.max_freq_mhz;
            state.ocGpuFreqSet = true;
        }
        if (state.isActive) renderFrame(true);
    }

    function onTopology(data) {
        if (!data || typeof data !== 'object') return;
        if (data.kernel_release) {
            state.kernelRelease = data.kernel_release;
            setText(dom['mhud-kernel-badge'], formatKernelBadge(data.kernel_release));
        }
        if (typeof data.cpu_physical_cores === 'number' && data.cpu_physical_cores > 0) {
            state.cpuCores = data.cpu_physical_cores;
        }
        if (typeof data.cpu_logical_cores === 'number' && data.cpu_logical_cores > 0) {
            state.cpuThreads = data.cpu_logical_cores;
        }
        if (typeof data.gpu_cu_active === 'number' && data.gpu_cu_active > 0) {
            state.gpuCuActive = data.gpu_cu_active;
            state.gpuShaders = data.gpu_cu_active * 64;
        }
        if (!state.ocCpuFreqSet && typeof data.cpu_max_mhz === 'number' && data.cpu_max_mhz > 0) {
            state.cpuTargetFreqMhz = data.cpu_max_mhz;
        }
        if (!state.ocCpuTempSet && typeof data.cpu_max_temp_c === 'number' && data.cpu_max_temp_c > 0) {
            state.cpuMaxTempC = data.cpu_max_temp_c;
        }
        if (!state.ocGpuFreqSet) {
            if (typeof data.gpu_max_freq_mhz === 'number' && data.gpu_max_freq_mhz > 0) {
                state.gpuMaxFreqMhz = data.gpu_max_freq_mhz;
            } else if (typeof data.gpu_max_mhz === 'number' && data.gpu_max_mhz > 0) {
                state.gpuMaxFreqMhz = data.gpu_max_mhz;
            }
        }
        if (typeof data.memory_total_gb === 'number' && data.memory_total_gb > 0) {
            state.memoryTotalGb = data.memory_total_gb;
        }
        if (state.isActive) renderFrame(true);
    }

    function setActive(active) {
        const next = Boolean(active);
        if (state.isActive === next) return;
        state.isActive = next;
        if (next) {
            // Defer force draw slightly to ensure layout widths are computed after display:none -> flex
            requestAnimationFrame(() => renderFrame(true));
        }
    }

    function init() {
        cacheDom();
        applyLanguageTexts();
        if (dom['mhud-lang-toggle']) {
            dom['mhud-lang-toggle'].addEventListener('click', () => {
                state.isPortuguese = !state.isPortuguese;
                try {
                    localStorage.setItem('bc250_hud_lang', state.isPortuguese ? 'pt' : 'en');
                } catch (_) {}
                applyLanguageTexts();
                renderFrame(true);
            });
        }
    }

    if (typeof document !== 'undefined') {
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', init);
        } else {
            init();
        }
    }

    window.BC250MobileHud = {
        onTelemetry,
        onTelemetryError,
        onTopology,
        onOverclock,
        setActive,
        renderFrame,
    };
})();
