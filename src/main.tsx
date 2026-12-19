import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AdminLayout } from './pages/AdminLayout';
import { BuilderPage } from './pages/BuilderPage';
import { CampaignPage } from './pages/CampaignPage';
import { Campaigns } from './pages/Campaigns';
import { KitPage } from './pages/KitPage';
import { Login } from './pages/Login';
import { Accounts } from './pages/member/Accounts';
import { Feed } from './pages/member/Feed';
import { Join, SignIn } from './pages/member/MemberAuth';
import { MemberLayout } from './pages/member/MemberLayout';
import { PickAccount } from './pages/member/PickAccount';
import { SampleConsent } from './pages/member/SampleConsent';
import { NewCampaign } from './pages/NewCampaign';
import { People } from './pages/People';
import { Person } from './pages/Person';
import './styles.css';
import './people.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Navigate to="/app" replace />} />
        <Route path="/login" element={<Login />} />
        <Route path="/k/:code" element={<KitPage />} />
        <Route path="/join" element={<Join />} />
        <Route path="/signin" element={<SignIn />} />
        <Route path="/app/sample-consent" element={<SampleConsent />} />
        <Route path="/app" element={<MemberLayout />}>
          <Route index element={<Feed />} />
          <Route path="accounts" element={<Accounts />} />
          <Route path="accounts/pick/:id" element={<PickAccount />} />
        </Route>
        <Route path="/admin" element={<AdminLayout />}>
          <Route index element={<Campaigns />} />
          <Route path="campaigns/new" element={<NewCampaign />} />
          <Route path="campaigns/:id" element={<CampaignPage />} />
          <Route path="campaigns/:id/builder" element={<BuilderPage />} />
          <Route path="people" element={<People />} />
          <Route path="people/:id" element={<Person />} />
        </Route>
        <Route path="*" element={<p className="page-message">Page not found.</p>} />
      </Routes>
    </BrowserRouter>
  </StrictMode>,
);
