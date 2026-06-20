/**
 * FocusFlow Pomodoro Timer JS
 * Handles Timer Engine, Web Audio API sound synthesis, Tasks, Statistics, and Settings.
 */

// ==========================================================================
// State Management
// ==========================================================================
const state = {
  mode: 'focus', // 'focus' | 'shortBreak' | 'longBreak'
  timeLeft: 25 * 60,
  totalDuration: 25 * 60,
  isRunning: false,
  timerInterval: null,
  
  // Custom durations (in seconds)
  durations: {
    focus: 25 * 60,
    shortBreak: 5 * 60,
    longBreak: 15 * 60
  },
  autoStart: false,
  
  // Tasks
  tasks: [],
  activeTaskId: null,
  
  // Statistics
  stats: {} // format: { 'YYYY-MM-DD': completedMinutes }
};

// SVG Circle circumference config
const CIRCLE_RADIUS = 146;
const CIRCUMFERENCE = 2 * Math.PI * CIRCLE_RADIUS;

// ==========================================================================
// Web Audio API Synth Engine (No external sound files required)
// ==========================================================================
let audioCtx = null;
let ambientNodes = {
  white: { source: null, gainNode: null },
  rain: { source: null, gainNode: null },
  waves: { source: null, gainNode: null, lfo: null }
};

function initAudioContext() {
  if (!audioCtx) {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume();
  }
}

/**
 * Play a warm metallic bell chime (Web Audio synthesis)
 */
function playBellChime() {
  initAudioContext();
  const now = audioCtx.currentTime;
  
  // Create multiple oscillators for rich bell-like harmonic chord
  const freqs = [523.25, 659.25, 783.99, 1046.50]; // C5, E5, G5, C6 chord
  const gainNode = audioCtx.createGain();
  gainNode.gain.setValueAtTime(0, now);
  gainNode.gain.linearRampToValueAtTime(0.3, now + 0.05);
  gainNode.gain.exponentialRampToValueAtTime(0.0001, now + 2.5); // 2.5s decay
  
  freqs.forEach((freq, index) => {
    const osc = audioCtx.createOscillator();
    osc.type = index === 0 ? 'sine' : 'triangle';
    osc.frequency.setValueAtTime(freq, now);
    
    // Add micro-detuning for chorus effect
    osc.detune.setValueAtTime((index - 1.5) * 5, now);
    
    osc.connect(gainNode);
    osc.start(now);
    osc.stop(now + 3.0);
  });
  
  gainNode.connect(audioCtx.destination);
}

/**
 * Noise buffers creation
 */
function createWhiteNoiseBuffer() {
  const bufferSize = 2 * audioCtx.sampleRate;
  const buffer = audioCtx.createBuffer(1, bufferSize, audioCtx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < bufferSize; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  return buffer;
}

function createBrownNoiseBuffer() {
  // Brownish/pink noise simulation (integration of random values)
  const bufferSize = 3 * audioCtx.sampleRate;
  const buffer = audioCtx.createBuffer(1, bufferSize, audioCtx.sampleRate);
  const data = buffer.getChannelData(0);
  let lastOut = 0.0;
  for (let i = 0; i < bufferSize; i++) {
    const white = Math.random() * 2 - 1;
    data[i] = (lastOut + (0.025 * white)) / 1.025;
    lastOut = data[i];
    data[i] *= 3.5; // Compensate amplitude loss
  }
  return buffer;
}

/**
 * Ambient sounds control
 */
function toggleAmbientSound(type, buttonEl, sliderEl) {
  initAudioContext();
  
  const node = ambientNodes[type];
  
  if (node.source) {
    // Already running, stop it
    try {
      node.source.stop();
    } catch(e) {}
    node.source = null;
    node.gainNode = null;
    if (node.lfo) {
      try { node.lfo.stop(); } catch(e) {}
      node.lfo = null;
    }
    
    buttonEl.classList.remove('active');
    buttonEl.innerHTML = '<i data-lucide="play"></i>';
    sliderEl.disabled = true;
    lucide.createIcons();
  } else {
    // Start ambient audio
    const gainNode = audioCtx.createGain();
    gainNode.gain.setValueAtTime(parseFloat(sliderEl.value), audioCtx.currentTime);
    
    let buffer;
    if (type === 'white') {
      buffer = createWhiteNoiseBuffer();
    } else { // rain and waves both use Brown noise as base
      buffer = createBrownNoiseBuffer();
    }
    
    const source = audioCtx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    
    if (type === 'waves') {
      // Connect LFO (Low Frequency Oscillator) to modulate volume like slow ocean waves
      // Modulates gain between (vol - 0.2) and (vol + 0.2) every 8 seconds
      const filter = audioCtx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(350, audioCtx.currentTime); // Deep ocean rumble
      
      const waveGain = audioCtx.createGain();
      waveGain.gain.setValueAtTime(0.1, audioCtx.currentTime);
      
      const lfo = audioCtx.createOscillator();
      lfo.frequency.value = 0.12; // ~8.3 seconds cycle
      
      const lfoGain = audioCtx.createGain();
      lfoGain.gain.value = 0.35; // depth of oscillation
      
      lfo.connect(lfoGain);
      lfoGain.connect(waveGain.gain);
      
      source.connect(filter);
      filter.connect(waveGain);
      waveGain.connect(gainNode);
      
      lfo.start();
      node.lfo = lfo;
    } else if (type === 'rain') {
      // Filter the noise to sound more like rain hits (bandpass)
      const filter = audioCtx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(600, audioCtx.currentTime);
      filter.Q.setValueAtTime(1.2, audioCtx.currentTime);
      
      source.connect(filter);
      filter.connect(gainNode);
    } else {
      source.connect(gainNode);
    }
    
    gainNode.connect(audioCtx.destination);
    source.start(0);
    
    node.source = source;
    node.gainNode = gainNode;
    
    buttonEl.classList.add('active');
    buttonEl.innerHTML = '<i data-lucide="pause"></i>';
    sliderEl.disabled = false;
    lucide.createIcons();
  }
}

function updateAmbientVolume(type, val) {
  const node = ambientNodes[type];
  if (node && node.gainNode) {
    node.gainNode.gain.setValueAtTime(parseFloat(val), audioCtx.currentTime);
  }
}

// ==========================================================================
// DOM Elements
// ==========================================================================
const timerBar = document.getElementById('progress-ring-bar');
const countdownEl = document.getElementById('timer-countdown');
const stateLabelEl = document.getElementById('timer-state-label');
const activeTaskEl = document.getElementById('timer-active-task');

const btnPlayPause = document.getElementById('btn-play-pause');
const btnReset = document.getElementById('btn-reset');
const btnSkip = document.getElementById('btn-skip');
const playIcon = document.getElementById('play-icon');

const tabFocus = document.getElementById('tab-focus');
const tabShortBreak = document.getElementById('tab-short-break');
const tabLongBreak = document.getElementById('tab-long-break');
const tabs = [tabFocus, tabShortBreak, tabLongBreak];

const taskInput = document.getElementById('task-input');
const btnAddTask = document.getElementById('btn-add-task');
const taskListEl = document.getElementById('task-list');
const taskCounterEl = document.getElementById('task-counter');

// Audio Controls
const btnAmbientWhite = document.getElementById('btn-ambient-white');
const volAmbientWhite = document.getElementById('vol-ambient-white');
const btnAmbientRain = document.getElementById('btn-ambient-rain');
const volAmbientRain = document.getElementById('vol-ambient-rain');
const btnAmbientWaves = document.getElementById('btn-ambient-waves');
const volAmbientWaves = document.getElementById('vol-ambient-waves');
const btnTestChime = document.getElementById('btn-test-chime');

// Modals & Triggers
const btnSettings = document.getElementById('btn-settings');
const btnStats = document.getElementById('btn-stats');
const modalSettings = document.getElementById('modal-settings');
const modalStats = document.getElementById('modal-stats');
const btnCloseSettings = document.getElementById('btn-close-settings');
const btnCloseStats = document.getElementById('btn-close-stats');
const btnSaveSettings = document.getElementById('btn-save-settings');
const btnResetStats = document.getElementById('btn-reset-stats');

// Settings Inputs
const setFocusTime = document.getElementById('set-focus-time');
const setShortBreak = document.getElementById('set-short-break');
const setLongBreak = document.getElementById('set-long-break');
const setAutoStart = document.getElementById('set-auto-start');

// Stats Values
const statTodayPomodoros = document.getElementById('stat-today-pomodoros');
const statTodayMinutes = document.getElementById('stat-today-minutes');
const barChartWeekly = document.getElementById('bar-chart-weekly');

// ==========================================================================
// Timer Logic
// ==========================================================================
function initTimerCircle() {
  timerBar.style.strokeDasharray = CIRCUMFERENCE;
  timerBar.style.strokeDashoffset = 0;
}

function updateTimerDisplay() {
  const mins = Math.floor(state.timeLeft / 60);
  const secs = state.timeLeft % 60;
  
  const displayString = `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  countdownEl.textContent = displayString;
  
  // Set tab title
  const stateEmoji = state.mode === 'focus' ? '🎯' : '☕';
  document.title = `${displayString} | ${stateEmoji} FocusFlow`;

  // Draw progress ring
  const offset = CIRCUMFERENCE - (state.timeLeft / state.totalDuration) * CIRCUMFERENCE;
  timerBar.style.strokeDashoffset = offset;
}

function setTimerMode(mode) {
  state.mode = mode;
  
  // Swap theme classes on body
  document.body.className = '';
  document.body.classList.add(`theme-${mode}`);
  
  // Update state label text
  if (mode === 'focus') {
    stateLabelEl.textContent = 'FOCUS';
    state.totalDuration = state.durations.focus;
  } else if (mode === 'shortBreak') {
    stateLabelEl.textContent = 'SHORT BREAK';
    state.totalDuration = state.durations.shortBreak;
  } else {
    stateLabelEl.textContent = 'LONG BREAK';
    state.totalDuration = state.durations.longBreak;
  }
  
  state.timeLeft = state.totalDuration;
  
  // Update active tab buttons visual
  tabs.forEach(tab => {
    if (tab.dataset.mode === mode) {
      tab.classList.add('active');
    } else {
      tab.classList.remove('active');
    }
  });

  pauseTimer();
  updateTimerDisplay();
}

function startTimer() {
  initAudioContext(); // Enable AudioContext on user interaction
  if (state.isRunning) return;
  
  state.isRunning = true;
  playIcon.setAttribute('data-lucide', 'pause');
  btnPlayPause.setAttribute('title', '일시정지');
  lucide.createIcons();

  // Tick calculation using timestamp correction (no interval drift)
  let expectedTime = Date.now() + 1000;
  
  state.timerInterval = setTimeout(function tick() {
    if (!state.isRunning) return;
    
    state.timeLeft--;
    
    if (state.timeLeft < 0) {
      handleSessionCompletion();
    } else {
      updateTimerDisplay();
      
      const drift = Date.now() - expectedTime;
      expectedTime += 1000;
      state.timerInterval = setTimeout(tick, Math.max(0, 1000 - drift));
    }
  }, 1000);
}

function pauseTimer() {
  state.isRunning = false;
  if (state.timerInterval) {
    clearTimeout(state.timerInterval);
    state.timerInterval = null;
  }
  playIcon.setAttribute('data-lucide', 'play');
  btnPlayPause.setAttribute('title', '시작');
  lucide.createIcons();
}

function resetTimer() {
  pauseTimer();
  state.timeLeft = state.totalDuration;
  updateTimerDisplay();
}

function skipTimer() {
  pauseTimer();
  // Simply cycle modes
  if (state.mode === 'focus') {
    // Cycle to shortBreak or longBreak
    setTimerMode('shortBreak');
  } else {
    setTimerMode('focus');
  }
}

function handleSessionCompletion() {
  playBellChime();
  
  const completedMode = state.mode;
  
  if (completedMode === 'focus') {
    // 1. Record completed focus session in statistics
    const minutesFocused = Math.round(state.durations.focus / 60);
    recordFocusSession(minutesFocused);
    
    // 2. Alert message
    showNotification('집중 시간이 끝났습니다! 편안한 휴식을 취하세요.');
    
    // 3. Move to break. Automate cycle or prompt.
    // If autoStart, start next break session
    setTimerMode('shortBreak');
    if (state.autoStart) {
      setTimeout(startTimer, 1000);
    }
  } else {
    // Completed a break
    showNotification('휴식이 끝났습니다! 다시 집중해 봅시다.');
    setTimerMode('focus');
    if (state.autoStart) {
      setTimeout(startTimer, 1000);
    }
  }
}

function showNotification(message) {
  // Desktop notifications if permitted
  if ('Notification' in window && Notification.permission === 'granted') {
    new Notification('FocusFlow', { body: message });
  } else {
    // Fallback simple alert or customized overlay
    alert(message);
  }
}

// ==========================================================================
// Tasks Operations
// ==========================================================================
function loadTasks() {
  const saved = localStorage.getItem('focusflow_tasks');
  state.tasks = saved ? JSON.parse(saved) : [];
  renderTasks();
}

function saveTasks() {
  localStorage.setItem('focusflow_tasks', JSON.stringify(state.tasks));
}

function renderTasks() {
  taskListEl.innerHTML = '';
  let completedCount = 0;
  
  state.tasks.forEach(task => {
    if (task.completed) completedCount++;
    
    const li = document.createElement('li');
    li.className = `task-item ${task.completed ? 'completed' : ''} ${task.id === state.activeTaskId ? 'active' : ''}`;
    li.dataset.id = task.id;
    
    li.innerHTML = `
      <div class="task-left">
        <div class="checkbox-circle">
          <i data-lucide="check"></i>
        </div>
        <span class="task-title">${escapeHTML(task.text)}</span>
      </div>
      <button class="btn-delete-task" title="삭제">
        <i data-lucide="trash-2" style="width: 14px; height: 14px;"></i>
      </button>
    `;
    
    // Add Click listener to select active task
    li.querySelector('.task-left').addEventListener('click', (e) => {
      // Toggle completion status if checked clicked
      if (e.target.closest('.checkbox-circle')) {
        toggleTaskComplete(task.id);
      } else {
        selectActiveTask(task.id);
      }
    });
    
    // Add Delete listener
    li.querySelector('.btn-delete-task').addEventListener('click', (e) => {
      e.stopPropagation();
      deleteTask(task.id);
    });
    
    taskListEl.appendChild(li);
  });
  
  taskCounterEl.textContent = `${completedCount}/${state.tasks.length}`;
  lucide.createIcons();
  
  // Keep Active Task Visual synced inside timer
  const activeTask = state.tasks.find(t => t.id === state.activeTaskId);
  if (activeTask && !activeTask.completed) {
    activeTaskEl.textContent = activeTask.text;
    activeTaskEl.classList.remove('no-task');
  } else {
    activeTaskEl.textContent = '과제를 선택하세요';
    activeTaskEl.classList.add('no-task');
    state.activeTaskId = null;
  }
}

function addTask(text) {
  if (!text.trim()) return;
  
  const newTask = {
    id: 'task_' + Date.now(),
    text: text.trim(),
    completed: false
  };
  
  state.tasks.push(newTask);
  saveTasks();
  renderTasks();
  
  // Auto-focus if it is the first task
  if (state.tasks.length === 1) {
    selectActiveTask(newTask.id);
  }
}

function toggleTaskComplete(id) {
  const task = state.tasks.find(t => t.id === id);
  if (task) {
    task.completed = !task.completed;
    if (task.completed && state.activeTaskId === id) {
      state.activeTaskId = null;
    }
    saveTasks();
    renderTasks();
  }
}

function selectActiveTask(id) {
  const task = state.tasks.find(t => t.id === id);
  if (task && !task.completed) {
    state.activeTaskId = (state.activeTaskId === id) ? null : id; // Toggle selection
    renderTasks();
  }
}

function deleteTask(id) {
  state.tasks = state.tasks.filter(t => t.id !== id);
  if (state.activeTaskId === id) {
    state.activeTaskId = null;
  }
  saveTasks();
  renderTasks();
}

function escapeHTML(str) {
  return str.replace(/[&<>'"]/g, 
    tag => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      "'": '&#39;',
      '"': '&quot;'
    }[tag] || tag)
  );
}

// ==========================================================================
// Statistics Operations
// ==========================================================================
function getTodayString() {
  const d = new Date();
  const year = d.getFullYear();
  const month = (d.getMonth() + 1).toString().padStart(2, '0');
  const day = d.getDate().toString().padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function loadStats() {
  const saved = localStorage.getItem('focusflow_stats');
  state.stats = saved ? JSON.parse(saved) : {};
  updateStatsDashboard();
}

function saveStats() {
  localStorage.setItem('focusflow_stats', JSON.stringify(state.stats));
}

function recordFocusSession(minutes) {
  const today = getTodayString();
  if (!state.stats[today]) {
    state.stats[today] = {
      minutes: 0,
      pomodoros: 0
    };
  }
  state.stats[today].minutes += minutes;
  state.stats[today].pomodoros += 1;
  
  saveStats();
  updateStatsDashboard();
}

function updateStatsDashboard() {
  const today = getTodayString();
  const todayData = state.stats[today] || { minutes: 0, pomodoros: 0 };
  
  statTodayPomodoros.textContent = todayData.pomodoros;
  statTodayMinutes.textContent = todayData.minutes;
  
  renderWeeklyChart();
}

function renderWeeklyChart() {
  barChartWeekly.innerHTML = '';
  
  // Calculate date keys for last 7 days
  const labels = [];
  const values = [];
  const daysKor = ['일', '월', '화', '수', '목', '금', '토'];
  
  for (let i = 6; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    
    const year = d.getFullYear();
    const month = (d.getMonth() + 1).toString().padStart(2, '0');
    const day = d.getDate().toString().padStart(2, '0');
    const key = `${year}-${month}-${day}`;
    
    labels.push(daysKor[d.getDay()]);
    
    const dayData = state.stats[key];
    values.push(dayData ? dayData.minutes : 0);
  }
  
  // Scale bar heights based on max duration
  const maxVal = Math.max(...values, 30); // scale reference is at least 30 minutes
  
  values.forEach((val, idx) => {
    const heightPercent = (val / maxVal) * 100;
    
    const barWrapper = document.createElement('div');
    barWrapper.className = 'chart-bar-wrapper';
    barWrapper.innerHTML = `
      <span class="chart-bar-value">${val > 0 ? val + 'm' : ''}</span>
      <div class="chart-bar-container">
        <div class="chart-bar" style="height: 0%"></div>
      </div>
      <span class="chart-label">${labels[idx]}</span>
    `;
    
    barChartWeekly.appendChild(barWrapper);
    
    // Trigger height transition in next frame
    setTimeout(() => {
      const bar = barWrapper.querySelector('.chart-bar');
      if (bar) bar.style.height = `${heightPercent}%`;
    }, 50);
  });
}

function resetStats() {
  if (confirm('모든 공부 통계 기록을 초기화하시겠습니까?')) {
    state.stats = {};
    saveStats();
    updateStatsDashboard();
  }
}

// ==========================================================================
// Settings Operations
// ==========================================================================
function loadSettings() {
  const savedDurations = localStorage.getItem('focusflow_durations');
  if (savedDurations) {
    state.durations = JSON.parse(savedDurations);
  }
  
  const savedAutoStart = localStorage.getItem('focusflow_autostart');
  if (savedAutoStart !== null) {
    state.autoStart = JSON.parse(savedAutoStart);
  }
  
  // Setup inputs
  setFocusTime.value = state.durations.focus / 60;
  setShortBreak.value = state.durations.shortBreak / 60;
  setLongBreak.value = state.durations.longBreak / 60;
  setAutoStart.checked = state.autoStart;
  
  // Set current time
  if (state.mode === 'focus') {
    state.totalDuration = state.durations.focus;
  } else if (state.mode === 'shortBreak') {
    state.totalDuration = state.durations.shortBreak;
  } else {
    state.totalDuration = state.durations.longBreak;
  }
  
  state.timeLeft = state.totalDuration;
  updateTimerDisplay();
}

function saveSettings() {
  const fMins = parseInt(setFocusTime.value) || 25;
  const sMins = parseInt(setShortBreak.value) || 5;
  const lMins = parseInt(setLongBreak.value) || 15;
  
  state.durations.focus = fMins * 60;
  state.durations.shortBreak = sMins * 60;
  state.durations.longBreak = lMins * 60;
  state.autoStart = setAutoStart.checked;
  
  localStorage.setItem('focusflow_durations', JSON.stringify(state.durations));
  localStorage.setItem('focusflow_autostart', JSON.stringify(state.autoStart));
  
  // Apply changes immediately
  setTimerMode(state.mode);
  closeModal(modalSettings);
}

// ==========================================================================
// Modal Control
// ==========================================================================
function openModal(modal) {
  modal.classList.add('active');
}

function closeModal(modal) {
  modal.classList.remove('active');
}

// ==========================================================================
// Event Listeners & Bootstrapping
// ==========================================================================
function initEvents() {
  // Timer Actions
  btnPlayPause.addEventListener('click', () => {
    if (state.isRunning) {
      pauseTimer();
    } else {
      startTimer();
    }
  });
  
  btnReset.addEventListener('click', resetTimer);
  btnSkip.addEventListener('click', skipTimer);
  
  // Mode Selection Tabs
  tabs.forEach(tab => {
    tab.addEventListener('click', (e) => {
      setTimerMode(e.target.dataset.mode);
    });
  });
  
  // Task Actions
  btnAddTask.addEventListener('click', () => {
    addTask(taskInput.value);
    taskInput.value = '';
  });
  
  taskInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      addTask(taskInput.value);
      taskInput.value = '';
    }
  });
  
  // Ambient Sound Toggles
  btnAmbientWhite.addEventListener('click', () => toggleAmbientSound('white', btnAmbientWhite, volAmbientWhite));
  volAmbientWhite.addEventListener('input', (e) => updateAmbientVolume('white', e.target.value));
  
  btnAmbientRain.addEventListener('click', () => toggleAmbientSound('rain', btnAmbientRain, volAmbientRain));
  volAmbientRain.addEventListener('input', (e) => updateAmbientVolume('rain', e.target.value));
  
  btnAmbientWaves.addEventListener('click', () => toggleAmbientSound('waves', btnAmbientWaves, volAmbientWaves));
  volAmbientWaves.addEventListener('input', (e) => updateAmbientVolume('waves', e.target.value));
  
  btnTestChime.addEventListener('click', playBellChime);
  
  // Modal Triggers
  btnSettings.addEventListener('click', () => openModal(modalSettings));
  btnCloseSettings.addEventListener('click', () => closeModal(modalSettings));
  btnSaveSettings.addEventListener('click', saveSettings);
  
  btnStats.addEventListener('click', () => {
    openModal(modalStats);
    renderWeeklyChart(); // Redraw chart animations
  });
  btnCloseStats.addEventListener('click', () => closeModal(modalStats));
  btnResetStats.addEventListener('click', resetStats);
  
  // Close modals on clicking backdrop
  window.addEventListener('click', (e) => {
    if (e.target === modalSettings) closeModal(modalSettings);
    if (e.target === modalStats) closeModal(modalStats);
  });
  
  // Request desktop notification permission early
  if ('Notification' in window && Notification.permission === 'default') {
    Notification.requestPermission();
  }
}

// Boot
window.addEventListener('DOMContentLoaded', () => {
  lucide.createIcons();
  initTimerCircle();
  loadSettings();
  loadTasks();
  loadStats();
  initEvents();
  updateTimerDisplay();
});
