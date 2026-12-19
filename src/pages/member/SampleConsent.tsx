// Offline mode only (FAKE_SOCIAL=true): stands in for a network's own sign-in and consent
// page, then sends the member back to the callback like the network would.

import { useSearchParams } from 'react-router-dom';
import { SOCIAL_SPEC, type SocialNetwork } from '../../api';
import { NetworkIcon } from '../../components/builder/icons';

export function SampleConsent() {
  const [params] = useSearchParams();
  const network = (params.get('network') ?? '') as SocialNetwork;
  const state = params.get('state') ?? '';
  const spec = SOCIAL_SPEC[network];
  if (!spec) return <p className="page-message">Unknown network.</p>;
  const callback = `/api/social/callback/${network === 'instagram' ? 'facebook' : network}`;
  const signInWith = network === 'instagram' ? 'Facebook' : spec.label;

  return (
    <div className="login">
      <div className="card login-card">
        <div className="login-head">
          <NetworkIcon network={network === 'instagram' ? 'facebook' : network} size={40} />
          <div>
            <p className="eyebrow sample-eyebrow">[SAMPLE] offline sign-in</p>
            <h1>Continue with {signInWith}</h1>
          </div>
        </div>
        <p>
          This page stands in for {signInWith}'s own sign-in, because the site runs in offline mode. Allowing connects a sample {spec.label}{' '}
          {network === 'facebook' ? 'Page' : 'account'}; nothing is sent to {spec.label}.
        </p>
        <a className="btn btn-primary btn-block" href={`${callback}?${new URLSearchParams({ code: 'sample', state })}`}>
          Allow
        </a>
        <a className="btn btn-block" href={`${callback}?${new URLSearchParams({ error: 'access_denied', state })}`}>
          Cancel
        </a>
      </div>
    </div>
  );
}
