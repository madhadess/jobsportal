import { StrictMode, lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/global.css';

const params = new URLSearchParams(location.search);
const dev = params.get('dev');
const RenderTest = lazy(() => import('./dev/RenderTest').then((m) => ({ default: m.RenderTest })));
const ShowcaseTest = lazy(() => import('./dev/ShowcaseTest').then((m) => ({ default: m.ShowcaseTest })));
const App = lazy(() => import('./ui/App').then((m) => ({ default: m.App })));

createRoot(document.getElementById('root')!).render(
  dev === 'render'
    ? <Suspense fallback={null}><RenderTest /></Suspense>
    : dev === 'showcase'
    ? <Suspense fallback={null}><ShowcaseTest /></Suspense>
    : <StrictMode><Suspense fallback={<div className="boot">YAKAR TOP: OVERDRIVE</div>}><App /></Suspense></StrictMode>,
);
