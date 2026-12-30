import { Navigate, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout';
import { ResumePage } from './pages/ResumePage';
import { ResumeDetailPage } from './pages/ResumeDetailPage';
import { SettingsPage } from './pages/SettingsPage';

export function App() {
  return (
    <Layout>
      <Routes>
        <Route path="/" element={<Navigate to="/resume" replace />} />
        <Route path="/resume" element={<ResumePage />} />
        <Route path="/resume/:id" element={<ResumeDetailPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="*" element={<Navigate to="/resume" replace />} />
      </Routes>
    </Layout>
  );
}
