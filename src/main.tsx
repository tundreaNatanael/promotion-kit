import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AdminLayout } from './pages/AdminLayout';
import { BuilderPage } from './pages/BuilderPage';
import { CampaignPage } from './pages/CampaignPage';
import { Campaigns } from './pages/Campaigns';
import { KitPage } from './pages/KitPage';
import { Login } from './pages/Login';
import { NewCampaign } from './pages/NewCampaign';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Navigate to="/admin" replace />} />
        <Route path="/login" element={<Login />} />
        <Route path="/k/:code" element={<KitPage />} />
        <Route path="/admin" element={<AdminLayout />}>
          <Route index element={<Campaigns />} />
          <Route path="campaigns/new" element={<NewCampaign />} />
          <Route path="campaigns/:id" element={<CampaignPage />} />
          <Route path="campaigns/:id/builder" element={<BuilderPage />} />
        </Route>
        <Route path="*" element={<p className="page-message">Page not found.</p>} />
      </Routes>
    </BrowserRouter>
  </StrictMode>,
);
