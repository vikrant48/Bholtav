import { configure } from '@testing-library/react';

// findBy* and waitFor give up after 1 s by default. A busy CI machine (every workspace's tests run
// at once) sometimes needs longer for a mocked request to render, so wait up to 5 s.
configure({ asyncUtilTimeout: 5_000 });
