import React from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { RunList } from './pages/RunList.jsx';
import { RunDetail } from './pages/RunDetail.jsx';
import { Baselines } from './pages/Baselines.jsx';
import { Audit } from './pages/Audit.jsx';
import { Projects } from './pages/Projects.jsx';
import { Analytics } from './pages/Analytics.jsx';
import { Settings } from './pages/Settings.jsx';
import { Landing } from './pages/Landing.jsx';
import { Login } from './pages/Login.jsx';
import { Register } from './pages/Register.jsx';
import { ModalProvider } from './components/Modal.jsx';
import { ProjectProvider } from './context/ProjectContext.jsx';
import { AuthProvider } from './context/AuthContext.jsx';
import { ProtectedRoute } from './components/ProtectedRoute.jsx';
import { AppLayout } from './components/AppLayout.jsx';

export function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <ModalProvider>
          <Routes>
            {/* Public */}
            <Route path="/" element={<Landing />} />
            <Route path="/login" element={<Login />} />
            <Route path="/register" element={<Register />} />

            {/* Protected app — persistent sidebar layout, content swaps in the Outlet */}
            <Route
              path="/app"
              element={
                <ProtectedRoute>
                  <ProjectProvider>
                    <AppLayout />
                  </ProjectProvider>
                </ProtectedRoute>
              }
            >
              <Route index element={<Navigate to="runs" replace />} />
              <Route path="runs" element={<RunList />} />
              <Route path="runs/:id" element={<RunDetail />} />
              <Route path="projects" element={<Projects />} />
              <Route path="analytics" element={<Analytics />} />
              <Route path="baselines" element={<Baselines />} />
              <Route path="audit" element={<Audit />} />
              <Route path="settings" element={<Settings />} />
              <Route path="*" element={<Navigate to="runs" replace />} />
            </Route>
          </Routes>
        </ModalProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
