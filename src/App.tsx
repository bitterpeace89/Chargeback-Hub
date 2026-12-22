import { useState } from 'react';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import { Dashboard } from './components/Dashboard';
import { getCriblBasePath } from './lib/env';
import { setDemoMode } from './lib/demo';
import { clearIssues } from './lib/diagnostics';

function App() {
  const basePath = getCriblBasePath();
  const [demoMode, setDemoModeState] = useState(false);

  const handleDemoModeChange = (on: boolean) => {
    setDemoMode(on);
    clearIssues();
    setDemoModeState(on);
  };

  return (
    <BrowserRouter basename={basePath}>
      <Routes>
        <Route
          path="/"
          element={<Dashboard key={demoMode ? 'demo' : 'live'} demoMode={demoMode} onDemoModeChange={handleDemoModeChange} />}
        />
      </Routes>
    </BrowserRouter>
  );
}

export default App;
