const { app, BrowserWindow, Tray, Menu, nativeImage, shell, dialog, ipcMain, session } = require('electron');
const path = require('path');
const fs = require('fs');

const LIVE_URL =
  process.env.GEOCENTER_DESKTOP_URL ||
  'https://my-webapp-c8fd0bc3-dyaeabahh9a4hzcq.westus3-01.azurewebsites.net';

const APP_TITLE = 'My GeoCenter — SargTechGroup';
const SETTINGS_FILE = path.join(app.getPath('userData'), 'desktop-settings.json');

let mainWindow = null;
let tray = null;
let isQuitting = false;
let shownTrayBalloon = false;

function loadSettings() {
  try {
    if (fs.existsSync(SETTINGS_FILE)) {
      const raw = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
      return {
        minimizeToTray: raw.minimizeToTray !== false,
        bounds: raw.bounds || { width: 1400, height: 900 },
        isMaximized: Boolean(raw.isMaximized),
      };
    }
  } catch {
    // ignore corrupt settings
  }
  return {
    minimizeToTray: true,
    bounds: { width: 1400, height: 900 },
    isMaximized: false,
  };
}

function saveSettings(patch) {
  try {
    const current = loadSettings();
    const next = { ...current, ...patch };
    fs.mkdirSync(path.dirname(SETTINGS_FILE), { recursive: true });
    fs.writeFileSync(SETTINGS_FILE, JSON.stringify(next, null, 2), 'utf8');
  } catch {
    // ignore disk errors
  }
}

let settings = loadSettings();

function resolveAppIconPath() {
  const candidates = [
    path.join(__dirname, 'icon.ico'),
    path.join(__dirname, '..', 'public', 'icon-512.png'),
    path.join(__dirname, '..', 'dist', 'icon-512.png'),
    path.join(__dirname, '..', 'public', 'icon-192.png'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return '';
}

function getAppIcon() {
  const p = resolveAppIconPath();
  if (!p) return nativeImage.createEmpty();
  return nativeImage.createFromPath(p);
}

function navigateToPath(routePath) {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow(routePath);
    return;
  }
  const target = `${LIVE_URL.replace(/\/$/, '')}${routePath.startsWith('/') ? routePath : `/${routePath}`}`;
  mainWindow.show();
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
  mainWindow.loadURL(target).catch(() => {});
}

function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow('/');
    return;
  }
  if (!mainWindow.isVisible()) mainWindow.show();
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
}

function buildAppMenu() {
  const template = [
    {
      label: 'File',
      submenu: [
        {
          label: 'Reload',
          accelerator: 'CmdOrCtrl+R',
          click: () => mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents.reload(),
        },
        {
          label: 'Force Reload (Clear Cache)',
          accelerator: 'CmdOrCtrl+Shift+R',
          click: () => mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents.reloadIgnoringCache(),
        },
        { type: 'separator' },
        {
          label: 'Print Current Page',
          accelerator: 'CmdOrCtrl+P',
          click: () => mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents.print(),
        },
        { type: 'separator' },
        {
          label: 'Minimize to System Tray on Close',
          type: 'checkbox',
          checked: settings.minimizeToTray,
          click: (item) => {
            settings.minimizeToTray = Boolean(item.checked);
            saveSettings({ minimizeToTray: settings.minimizeToTray });
            refreshTrayMenu();
          },
        },
        {
          label: 'Hide to System Tray Now',
          click: () => mainWindow && !mainWindow.isDestroyed() && mainWindow.hide(),
        },
        { type: 'separator' },
        {
          label: 'Quit My GeoCenter',
          accelerator: 'Alt+F4',
          click: () => {
            isQuitting = true;
            app.quit();
          },
        },
      ],
    },
    {
      label: 'Navigate',
      submenu: [
        { label: 'Delivery Dispatch Board', click: () => navigateToPath('/delivery') },
        { label: 'Delivery Gantt Schedule', click: () => navigateToPath('/delivery-schedule') },
        { label: 'Delivery Live Map', click: () => navigateToPath('/delivery-map') },
        { label: 'Company Client Portal', click: () => navigateToPath('/company-portal') },
        { type: 'separator' },
        { label: 'GIS Interactive Map', click: () => navigateToPath('/map') },
        { label: 'GIS / CAD / GPS Converter', click: () => navigateToPath('/') },
        { label: 'Survey & Geodesy Suite', click: () => navigateToPath('/survey-tools') },
        { label: 'Account Connect & Team', click: () => navigateToPath('/connect') },
        { type: 'separator' },
        { label: 'Instructions & FAQ', click: () => navigateToPath('/help') },
      ],
    },
    {
      label: 'View',
      submenu: [
        {
          label: 'Back',
          accelerator: 'Alt+Left',
          click: () => mainWindow?.webContents.navigationHistory.canGoBack() && mainWindow.webContents.navigationHistory.goBack(),
        },
        {
          label: 'Forward',
          accelerator: 'Alt+Right',
          click: () => mainWindow?.webContents.navigationHistory.canGoForward() && mainWindow.webContents.navigationHistory.goForward(),
        },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        { role: 'toggleDevTools' },
      ],
    },
    {
      label: 'Help',
      submenu: [
        { label: 'Instructions & FAQ', click: () => navigateToPath('/help') },
        {
          label: 'Open in Web Browser',
          click: () => shell.openExternal(LIVE_URL),
        },
        { type: 'separator' },
        {
          label: 'About My GeoCenter',
          click: () => {
            dialog.showMessageBox(mainWindow || undefined, {
              type: 'info',
              title: 'About My GeoCenter',
              message: 'My GeoCenter Desktop for Windows',
              detail:
                `Version ${app.getVersion()}\n` +
                'GIS/CAD/GPS Converter, Canadian ATS LSD Map & Delivery Dispatch Console.\n\n' +
                '© 2026 SargTechGroup. All rights reserved.',
            });
          },
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function refreshTrayMenu() {
  if (!tray) return;
  const menu = Menu.buildFromTemplate([
    { label: 'Show My GeoCenter', click: () => showMainWindow() },
    { type: 'separator' },
    { label: 'Delivery Dispatch Board', click: () => navigateToPath('/delivery') },
    { label: 'Delivery Gantt Schedule', click: () => navigateToPath('/delivery-schedule') },
    { label: 'Delivery Live Map', click: () => navigateToPath('/delivery-map') },
    { label: 'GIS Interactive Map', click: () => navigateToPath('/map') },
    { label: 'GIS / CAD File Converter', click: () => navigateToPath('/') },
    { type: 'separator' },
    {
      label: 'Minimize to Tray on Close',
      type: 'checkbox',
      checked: settings.minimizeToTray,
      click: (item) => {
        settings.minimizeToTray = Boolean(item.checked);
        saveSettings({ minimizeToTray: settings.minimizeToTray });
        buildAppMenu();
      },
    },
    {
      label: 'Reload Live App',
      click: () => {
        showMainWindow();
        mainWindow?.webContents.reload();
      },
    },
    { type: 'separator' },
    {
      label: 'Quit My GeoCenter',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);
  tray.setContextMenu(menu);
}

function createTray() {
  if (tray) return;
  const icon = getAppIcon();
  const trayIcon = icon.isEmpty() ? icon : icon.resize({ width: 16, height: 16 });
  tray = new Tray(trayIcon);
  tray.setToolTip(`${APP_TITLE} — Live Dispatch & GIS`);
  tray.on('click', () => {
    if (mainWindow && mainWindow.isVisible() && !mainWindow.isMinimized()) {
      mainWindow.focus();
    } else {
      showMainWindow();
    }
  });
  tray.on('double-click', () => showMainWindow());
  refreshTrayMenu();
}

function createMainWindow(initialPath = '/') {
  const b = settings.bounds || { width: 1400, height: 900 };
  mainWindow = new BrowserWindow({
    width: Math.max(960, Number(b.width) || 1400),
    height: Math.max(640, Number(b.height) || 900),
    minWidth: 900,
    minHeight: 600,
    title: APP_TITLE,
    icon: getAppIcon(),
    backgroundColor: '#0f172a',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false, // Keep dispatch & assignment polling alive while minimized to tray
    },
  });

  if (settings.isMaximized) {
    mainWindow.maximize();
  }

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  // Save window size/position
  const persistBounds = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const isMax = mainWindow.isMaximized();
    if (!isMax) {
      const bounds = mainWindow.getBounds();
      settings.bounds = { width: bounds.width, height: bounds.height };
    }
    settings.isMaximized = isMax;
    saveSettings({ bounds: settings.bounds, isMaximized: settings.isMaximized });
  };
  mainWindow.on('resize', persistBounds);
  mainWindow.on('maximize', persistBounds);
  mainWindow.on('unmaximize', persistBounds);

  // Minimize to system tray on close instead of quitting
  mainWindow.on('close', (event) => {
    if (!isQuitting && settings.minimizeToTray) {
      event.preventDefault();
      mainWindow.hide();
      if (!shownTrayBalloon && tray && process.platform === 'win32') {
        shownTrayBalloon = true;
        try {
          tray.displayBalloon({
            title: 'My GeoCenter is still running',
            content: 'Minimized to the system tray for live delivery dispatch & assignment alerts. Right-click the tray icon to quit.',
          });
        } catch {
          // ignore if OS suppresses balloons
        }
      }
    }
  });

  // Handle popups: allow print/invoice blank windows natively, open external URLs in default browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (!url || url === 'about:blank' || url.startsWith('blob:') || url.startsWith('data:')) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 1020,
          height: 820,
          title: 'My GeoCenter — Document / Invoice Preview',
          icon: getAppIcon(),
          autoHideMenuBar: true,
          webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
          },
        },
      };
    }
    try {
      const targetOrigin = new URL(url).origin;
      const appOrigin = new URL(LIVE_URL).origin;
      if (targetOrigin === appOrigin) {
        return { action: 'allow' };
      }
    } catch {
      // fall through to external
    }
    shell.openExternal(url).catch(() => {});
    return { action: 'deny' };
  });

  // Graceful offline fallback if live server cannot be reached
  mainWindow.webContents.on('did-fail-load', (_event, errorCode, _errorDesc, validatedURL, isMainFrame) => {
    if (!isMainFrame) return;
    if (errorCode === -3) return; // ERR_ABORTED (normal redirect)
    if (validatedURL && validatedURL.startsWith('file://')) return;
    mainWindow?.loadFile(path.join(__dirname, 'offline.html')).catch(() => {});
  });

  const targetUrl = `${LIVE_URL.replace(/\/$/, '')}${initialPath.startsWith('/') ? initialPath : `/${initialPath}`}`;
  mainWindow.loadURL(targetUrl).catch(() => {
    mainWindow?.loadFile(path.join(__dirname, 'offline.html')).catch(() => {});
  });
}

// Single-instance lock so clicking the desktop icon restores the tray window
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    showMainWindow();
  });

  app.whenReady().then(() => {
    // Allow notifications, geolocation, and media permissions for the trusted app origin
    session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
      const allowed = new Set(['notifications', 'geolocation', 'media', 'clipboard-read', 'clipboard-sanitized-write']);
      callback(allowed.has(permission));
    });

    ipcMain.handle('desktop:retry-live', () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.loadURL(LIVE_URL).catch(() => {});
      }
    });

    ipcMain.handle('desktop:open-offline-gis', () => {
      const localDist = path.join(__dirname, '..', 'dist', 'index.html');
      if (mainWindow && !mainWindow.isDestroyed() && fs.existsSync(localDist)) {
        mainWindow.loadFile(localDist).catch(() => {});
      }
    });

    ipcMain.handle('desktop:get-info', () => ({
      isDesktop: true,
      platform: process.platform,
      version: app.getVersion(),
      minimizeToTray: settings.minimizeToTray,
    }));

    buildAppMenu();
    createTray();
    createMainWindow('/');
  });

  app.on('before-quit', () => {
    isQuitting = true;
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin' && (!settings.minimizeToTray || isQuitting)) {
      app.quit();
    }
  });
}
