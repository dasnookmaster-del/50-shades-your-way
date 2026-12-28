```react
import React from 'react';
import StoryChat from '../components/StoryChat';
import { UpgradeButton } from './components/UpgradeButton';

export default function App() {
  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', padding: '12px' }}>
        <UpgradeButton />
      </div>
      <StoryChat />
    </div>
  );
}
```
