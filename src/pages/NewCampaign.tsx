import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api';
import { CampaignForm } from '../components/CampaignForm';

export function NewCampaign() {
  const navigate = useNavigate();
  return (
    <div className="stack">
      <Link to="/admin" className="back">
        ← All campaigns
      </Link>
      <h1>New campaign</h1>
      <section className="card">
        <CampaignForm
          submitLabel="Create campaign"
          onSubmit={async (input) => {
            const { id } = await api<{ id: number }>('/campaigns', { body: input });
            navigate(`/admin/campaigns/${id}`);
          }}
        />
      </section>
    </div>
  );
}
