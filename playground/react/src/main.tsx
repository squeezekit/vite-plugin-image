import { createRoot } from 'react-dom/client'
import hero from './hero.jpg'

function App() {
  return (
    <main>
      <h1>React</h1>
      <img id="plain" src={hero} alt="Mountains at sunset" />
      <img id="srcset" src="./hero.jpg" srcSet="./hero-800.jpg 800w, ./hero.jpg 2400w" sizes="50vw" alt="" />
      {[1, 2].map((n) => (
        <img key={n} src="./hero-800.jpg" width="200" loading="lazy" alt="" />
      ))}
    </main>
  )
}

createRoot(document.getElementById('app')!).render(<App />)
