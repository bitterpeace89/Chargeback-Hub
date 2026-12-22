import { BrowserRouter, Routes, Route } from 'react-router-dom';
import { Dashboard } from './components/Dashboard';
import { getCriblBasePath } from './lib/env';

function App() {
  const basePath = getCriblBasePath();

  return (
    <BrowserRouter basename={basePath}>
      <Routes>
        <Route path="/" element={<Dashboard />} />
      </Routes>
    </BrowserRouter>
  );
}

export default App;
