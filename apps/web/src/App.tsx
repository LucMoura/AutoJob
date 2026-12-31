import { Navigate, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout';
import { ResumePage } from './pages/ResumePage';
import { ResumeDetailPage } from './pages/ResumeDetailPage';
import { SettingsPage } from './pages/SettingsPage';
import { JobsPage } from './pages/JobsPage';
import { TaskRunsPage } from './pages/TaskRunsPage';
import { ApplicationsPage } from './pages/ApplicationsPage';
import { ControlPage } from './pages/ControlPage';

export function App() {
  return (
    <Layout>
      <Routes>
        <Route path="/" element={<Navigate to="/resume" replace />} />
        <Route path="/resume" element={<ResumePage />} />
        <Route path="/resume/:id" element={<ResumeDetailPage />} />
        <Route path="/jobs" element={<JobsPage />} />
        <Route path="/applications" element={<ApplicationsPage />} />
        <Route path="/task-runs" element={<TaskRunsPage />} />
        <Route path="/control" element={<ControlPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="*" element={<Navigate to="/resume" replace />} />
      </Routes>
    </Layout>
  );
}
