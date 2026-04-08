import React, { useEffect, useRef, useState } from 'react';
import { Play, Pause, RotateCcw, Activity, Zap } from 'lucide-react';

// --- Physics Constants ---
const PHYS = {
  omega: 0.08,      // qB/m (normalized magnetic field effect)
  v0: 14.4,         // Initial velocity
  d: 200,           // Distance between plates
  dt: 0.2,          // Time step for integration
  dE: 0.005,        // Electric field increment per absorbed particle
  spawnRate: 15,    // Spawn a particle every N steps
};

// Theoretical maximum normalized electric field (from Option C in the problem)
// E_max = Bv - (qB^2 d) / 2m => E_norm_max = omega * v0 - (omega^2 * d) / 2
const E_MAX = PHYS.omega * PHYS.v0 - (PHYS.omega * PHYS.omega * PHYS.d) / 2;

type Particle = {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  history: { x: number; y: number }[];
  dead: boolean;
  spawnStep: number;
};

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [isPlaying, setIsPlaying] = useState(true);
  const [showVectors, setShowVectors] = useState(true);
  const [speedMultiplier, setSpeedMultiplier] = useState(2);
  
  // UI State for the dashboard
  const [currentE, setCurrentE] = useState(0);
  const [absorbedCount, setAbsorbedCount] = useState(0);

  // Mutable physics state (avoid React re-renders for every frame)
  const stateRef = useRef({
    particles: [] as Particle[],
    E_norm: 0,
    stepCount: 0,
    absorbed: 0,
    nextParticleId: 0,
    lastSpawnStep: 0,
  });

  const animationRef = useRef<number>();

  const resetSimulation = () => {
    stateRef.current = {
      particles: [],
      E_norm: 0,
      stepCount: 0,
      absorbed: 0,
      nextParticleId: 0,
      lastSpawnStep: 0,
    };
    setCurrentE(0);
    setAbsorbedCount(0);
    if (!isPlaying) setIsPlaying(true);
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const width = canvas.width;
    const height = canvas.height;
    
    // Coordinate mapping: physical (x, y) -> canvas (cx, cy)
    // Origin (0,0) is at bottom-left of the plates
    const offsetX = 100;
    const offsetY = height - 100;

    const drawArrow = (fromX: number, fromY: number, toX: number, toY: number, color: string) => {
      const headlen = 8;
      const dx = toX - fromX;
      const dy = toY - fromY;
      const angle = Math.atan2(dy, dx);
      
      ctx.beginPath();
      ctx.moveTo(fromX, fromY);
      ctx.lineTo(toX, toY);
      ctx.lineTo(toX - headlen * Math.cos(angle - Math.PI / 6), toY - headlen * Math.sin(angle - Math.PI / 6));
      ctx.moveTo(toX, toY);
      ctx.lineTo(toX - headlen * Math.cos(angle + Math.PI / 6), toY - headlen * Math.sin(angle + Math.PI / 6));
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.stroke();
    };

    const render = () => {
      ctx.clearRect(0, 0, width, height);

      const state = stateRef.current;

      // Draw Plates
      ctx.fillStyle = '#94a3b8'; // slate-400
      // Top plate (M)
      ctx.fillRect(offsetX, offsetY - PHYS.d - 10, 600, 10);
      // Bottom plate (N)
      ctx.fillRect(offsetX, offsetY, 600, 10);

      // Draw Labels
      ctx.fillStyle = '#334155';
      ctx.font = '16px sans-serif';
      ctx.fillText('M 板 (收集极)', offsetX + 610, offsetY - PHYS.d);
      ctx.fillText('N 板 (发射极, 接地)', offsetX + 610, offsetY + 10);
      
      // Draw Magnetic Field (crosses)
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 1;
      for (let x = offsetX + 20; x < offsetX + 600; x += 40) {
        for (let y = offsetY - PHYS.d + 20; y < offsetY; y += 40) {
          ctx.beginPath();
          ctx.moveTo(x - 4, y - 4); ctx.lineTo(x + 4, y + 4);
          ctx.moveTo(x + 4, y - 4); ctx.lineTo(x - 4, y + 4);
          ctx.stroke();
        }
      }
      ctx.fillStyle = '#94a3b8';
      ctx.fillText('B (向里)', offsetX + 300, offsetY - PHYS.d / 2);

      // Draw accumulated charges on Top Plate
      const chargeDensity = Math.min(1, state.E_norm / E_MAX);
      if (chargeDensity > 0) {
        ctx.fillStyle = `rgba(239, 68, 68, ${chargeDensity})`; // red-500
        ctx.font = '20px sans-serif';
        for (let x = offsetX + 50; x < offsetX + 550; x += 30) {
          ctx.fillText('+', x, offsetY - PHYS.d - 15);
        }
      }

      // Draw Electric Field lines (downwards)
      if (chargeDensity > 0.1) {
        ctx.strokeStyle = `rgba(239, 68, 68, ${chargeDensity * 0.5})`;
        ctx.lineWidth = 2;
        for (let x = offsetX + 65; x < offsetX + 550; x += 60) {
          drawArrow(x, offsetY - PHYS.d + 5, x, offsetY - 5, `rgba(239, 68, 68, ${chargeDensity * 0.5})`);
        }
      }

      // Draw Particles
      state.particles.forEach(p => {
        const cx = offsetX + p.x;
        const cy = offsetY - p.y;

        // Trail
        if (p.history.length > 1) {
          ctx.beginPath();
          ctx.moveTo(offsetX + p.history[0].x, offsetY - p.history[0].y);
          for (let i = 1; i < p.history.length; i++) {
            ctx.lineTo(offsetX + p.history[i].x, offsetY - p.history[i].y);
          }
          ctx.strokeStyle = 'rgba(59, 130, 246, 0.4)'; // blue-500
          ctx.lineWidth = 2;
          ctx.stroke();
        }

        // Particle body
        ctx.beginPath();
        ctx.arc(cx, cy, 4, 0, Math.PI * 2);
        ctx.fillStyle = '#3b82f6'; // blue-500
        ctx.fill();

        // Vectors
        if (showVectors) {
          // Lorentz Force: a_L = (-omega * vy, omega * vx)
          // In canvas coords: dx = a_Lx, dy = -a_Ly
          const aLx = -PHYS.omega * p.vy;
          const aLy = PHYS.omega * p.vx;
          const scaleL = 30; // Increased scale for better visibility
          drawArrow(cx, cy, cx + aLx * scaleL, cy - aLy * scaleL, '#10b981'); // emerald-500

          // Electric Force: a_E = (0, -E_norm)
          if (state.E_norm > 0) {
            const aEy = -state.E_norm;
            const scaleE = 30; // Match Lorentz scale
            drawArrow(cx, cy, cx, cy - aEy * scaleE, '#ef4444'); // red-500
          }
        }
      });
    };

    const updatePhysics = () => {
      const state = stateRef.current;
      
      // Spawn new particle
      if (state.stepCount - state.lastSpawnStep >= PHYS.spawnRate) {
        state.particles.push({
          id: state.nextParticleId++,
          x: 0,
          y: 0, // Start exactly at the bottom plate
          vx: PHYS.v0,
          vy: 0,
          history: [],
          dead: false,
          spawnStep: state.stepCount,
        });
        state.lastSpawnStep = state.stepCount;
      }

      // Pre-calculate common terms for the exact analytical integration
      const vd = state.E_norm / PHYS.omega;
      const wt = PHYS.omega * PHYS.dt;
      const cos_wt = Math.cos(wt);
      const sin_wt = Math.sin(wt);

      state.particles.forEach(p => {
        if (p.dead) return;

        // Record history
        if (state.stepCount % 2 === 0) {
          p.history.push({ x: p.x, y: p.y });
          if (p.history.length > 250) p.history.shift(); // Longer trail
        }

        // Exact analytical solution for constant E and B fields
        const vx0_minus_vd = p.vx - vd;
        const vy0 = p.vy;

        // Update position
        p.x = p.x + vd * PHYS.dt + (vx0_minus_vd / PHYS.omega) * sin_wt - (vy0 / PHYS.omega) * (1 - cos_wt);
        p.y = p.y + (vx0_minus_vd / PHYS.omega) * (1 - cos_wt) + (vy0 / PHYS.omega) * sin_wt;

        // Update velocity
        p.vx = vd + vx0_minus_vd * cos_wt - vy0 * sin_wt;
        p.vy = vx0_minus_vd * sin_wt + vy0 * cos_wt;

        // Collisions
        if (p.y >= PHYS.d) {
          // Hit top plate
          // If we are practically at steady state, let it slide/tangent!
          if (state.E_norm < E_MAX * 0.999) {
            p.dead = true;
            state.absorbed++;
            // Increase E field, clamp exactly at E_MAX
            state.E_norm = Math.min(state.E_norm + PHYS.dE, E_MAX); 
          }
          // If E_norm is exactly E_MAX, the analytical max height is exactly d.
          // It will naturally turn around and form a beautiful cycloid arch.
        } else if (p.y <= 0 && state.stepCount - p.spawnStep > 10) {
          // Hit bottom plate (after spawning and completing an arch)
          p.dead = true;
        } else if (p.x > 800) {
          // Went off screen
          p.dead = true;
        }
      });

      // Remove dead particles
      state.particles = state.particles.filter(p => !p.dead);
      state.stepCount++;
    };

    const loop = () => {
      if (isPlaying) {
        for (let i = 0; i < speedMultiplier; i++) {
          updatePhysics();
        }
        // Update UI state periodically
        if (stateRef.current.stepCount % 10 === 0) {
          setCurrentE(stateRef.current.E_norm);
          setAbsorbedCount(stateRef.current.absorbed);
        }
      }
      render();
      animationRef.current = requestAnimationFrame(loop);
    };

    animationRef.current = requestAnimationFrame(loop);

    return () => {
      if (animationRef.current) cancelAnimationFrame(animationRef.current);
    };
  }, [isPlaying, showVectors, speedMultiplier]);

  const progress = Math.min(100, (currentE / E_MAX) * 100);
  const isSteady = currentE >= E_MAX * 0.99;

  return (
    <div className="min-h-screen bg-slate-50 p-8 font-sans text-slate-800">
      <div className="max-w-6xl mx-auto space-y-6">
        
        {/* Header */}
        <div className="bg-white p-6 rounded-2xl shadow-sm border border-slate-200 flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
              <Zap className="text-amber-500" />
              磁流体发电机变体：电场积累与稳态过程
            </h1>
            <p className="text-slate-500 mt-1">
              正离子束射入正交电磁场，打在极板上积累电荷，最终达到稳态。
            </p>
          </div>
          <div className="text-right">
            <div className="text-sm text-slate-500">理论最大电压 (正比于电场)</div>
            <div className="text-xl font-mono font-semibold text-slate-700">
              U_max = Bd(v - qBd/2m)
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
          
          {/* Main Canvas Area */}
          <div className="lg:col-span-3 bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
            <div className="p-4 border-b border-slate-100 bg-slate-50/50 flex justify-between items-center">
              <div className="flex items-center gap-4">
                <button 
                  onClick={() => setIsPlaying(!isPlaying)}
                  className="flex items-center gap-2 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg font-medium transition-colors"
                >
                  {isPlaying ? <Pause size={18} /> : <Play size={18} />}
                  {isPlaying ? '暂停' : '播放'}
                </button>
                <button 
                  onClick={resetSimulation}
                  className="flex items-center gap-2 px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg font-medium transition-colors"
                >
                  <RotateCcw size={18} />
                  重置
                </button>
              </div>
              
              <div className="flex items-center gap-3">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input 
                    type="checkbox" 
                    checked={showVectors}
                    onChange={(e) => setShowVectors(e.target.checked)}
                    className="w-4 h-4 text-blue-600 rounded border-slate-300 focus:ring-blue-500"
                  />
                  <span className="text-sm font-medium text-slate-700">显示受力箭头</span>
                </label>
                <div className="h-4 w-px bg-slate-300 mx-2"></div>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium text-slate-700">速度:</span>
                  <select 
                    value={speedMultiplier}
                    onChange={(e) => setSpeedMultiplier(Number(e.target.value))}
                    className="bg-slate-100 border-none rounded-md text-sm py-1 pl-2 pr-6 focus:ring-0 cursor-pointer"
                  >
                    <option value={1}>1x</option>
                    <option value={2}>2x</option>
                    <option value={4}>4x</option>
                    <option value={8}>8x</option>
                  </select>
                </div>
              </div>
            </div>
            
            <div className="relative bg-slate-50 flex justify-center items-center p-4">
              <canvas 
                ref={canvasRef} 
                width={800} 
                height={500} 
                className="bg-white rounded-xl shadow-inner border border-slate-200"
              />
              
              {/* Legend overlay */}
              <div className="absolute bottom-8 right-8 bg-white/90 backdrop-blur p-3 rounded-lg border border-slate-200 shadow-sm text-xs space-y-2">
                <div className="font-semibold text-slate-700 mb-1">图例</div>
                <div className="flex items-center gap-2">
                  <div className="w-3 h-3 rounded-full bg-blue-500"></div>
                  <span>正离子 (q &gt; 0)</span>
                </div>
                <div className="flex items-center gap-2">
                  <div className="w-4 h-0.5 bg-emerald-500"></div>
                  <span>洛伦兹力 F_L</span>
                </div>
                <div className="flex items-center gap-2">
                  <div className="w-4 h-0.5 bg-red-500"></div>
                  <span>电场力 F_E</span>
                </div>
              </div>
            </div>
          </div>

          {/* Dashboard Sidebar */}
          <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-6 flex flex-col gap-6">
            <div>
              <h3 className="text-lg font-bold text-slate-800 flex items-center gap-2 mb-4">
                <Activity size={20} className="text-blue-500" />
                系统状态
              </h3>
              
              <div className="space-y-6">
                {/* Status Indicator */}
                <div className="p-4 rounded-xl border border-slate-100 bg-slate-50">
                  <div className="text-sm text-slate-500 mb-1">当前阶段</div>
                  <div className={`text-lg font-bold ${isSteady ? 'text-emerald-600' : 'text-amber-600'}`}>
                    {isSteady ? '已达稳态 (离子不再打在极板上)' : '电场积累中...'}
                  </div>
                </div>

                {/* Electric Field Progress */}
                <div>
                  <div className="flex justify-between text-sm mb-2">
                    <span className="text-slate-600 font-medium">极板间电场强度 (E)</span>
                    <span className="text-slate-900 font-mono">{(progress).toFixed(1)}%</span>
                  </div>
                  <div className="h-3 w-full bg-slate-100 rounded-full overflow-hidden">
                    <div 
                      className="h-full bg-gradient-to-r from-amber-400 to-red-500 transition-all duration-300 ease-out"
                      style={{ width: `${progress}%` }}
                    ></div>
                  </div>
                  <div className="flex justify-between text-xs text-slate-400 mt-1">
                    <span>0</span>
                    <span>E_max</span>
                  </div>
                </div>

                {/* Stats */}
                <div className="grid grid-cols-2 gap-4">
                  <div className="p-3 rounded-xl border border-slate-100 bg-slate-50">
                    <div className="text-xs text-slate-500 mb-1">吸收离子数</div>
                    <div className="text-xl font-mono font-semibold text-slate-800">{absorbedCount}</div>
                  </div>
                  <div className="p-3 rounded-xl border border-slate-100 bg-slate-50">
                    <div className="text-xs text-slate-500 mb-1">洛伦兹力</div>
                    <div className="text-sm font-medium text-emerald-600">qvB (向上)</div>
                  </div>
                </div>
                
                {/* Explanation */}
                <div className="text-sm text-slate-600 leading-relaxed bg-blue-50 p-4 rounded-xl border border-blue-100">
                  <p className="font-semibold text-blue-800 mb-2">物理过程解析：</p>
                  <ol className="list-decimal pl-4 space-y-1">
                    <li>初始时无电场，离子受向上洛伦兹力做圆周运动，打在M板上。</li>
                    <li>M板积累正电荷，产生向下电场，离子受向下电场力。</li>
                    <li>电场力抵消部分洛伦兹力，离子轨迹最高点下降。</li>
                    <li>当最高点刚好等于板间距 d 时，不再有电荷积累，达到稳态。</li>
                  </ol>
                </div>
              </div>
            </div>
          </div>

        </div>
      </div>
    </div>
  );
}
