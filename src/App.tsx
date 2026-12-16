import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { Controller } from './app/controller';
import DamagedScreen from './components/DamagedScreen';
import NameScreen from './components/NameScreen';
import PrivacyScreen from './components/PrivacyScreen';
import RoomScreen from './components/RoomScreen';
import StartScreen from './components/StartScreen';
import ThemeSwitch from './components/ThemeSwitch';
import { applySavedTheme } from './theme';

export default function App({ controller }: { controller: Controller }) {
  const view = useSyncExternalStore(controller.subscribe, controller.getView);
  // The theme is forgotten too, and then the switch has to read it again.
  const [themeKey, setThemeKey] = useState(0);
  const forget = () => {
    controller.forget();
    applySavedTheme();
    setThemeKey((key) => key + 1);
  };
  const main = useRef<HTMLElement>(null);
  const shownScreen = useRef(view.screen);

  useEffect(() => {
    document.title = view.screen === 'privacy' ? 'Privacy – Room' : 'Room';
  }, [view.screen]);

  // The button that was pressed is gone after a screen change, so give focus a place to land.
  useEffect(() => {
    if (shownScreen.current === view.screen) return;
    shownScreen.current = view.screen;
    main.current?.querySelector<HTMLElement>('[data-focus]')?.focus();
  }, [view.screen]);

  return (
    <div className="page">
      <header className="site-header">
        <span className="brand">Room</span>
        <ThemeSwitch key={themeKey} />
      </header>
      <main ref={main}>
        {view.screen === 'start' && <StartScreen onCreate={controller.createRoom} />}
        {view.screen === 'damaged' && <DamagedScreen onCreate={controller.createRoom} />}
        {view.screen === 'privacy' && <PrivacyScreen onForget={forget} />}
        {view.screen === 'name' && <NameScreen key={view.code} onJoin={controller.join} />}
        {view.screen === 'room' && (
          <RoomScreen
            session={view.session}
            call={view.call}
            table={view.table}
            onLeave={controller.leave}
            onJoinAgain={controller.joinAgain}
            onCreate={controller.createRoom}
          />
        )}
      </main>
      <footer className="site-footer">
        {/* New tabs, because leaving this page would leave the room. */}
        <a href="https://ybz.vercel.app" target="_blank" rel="noreferrer">
          Made by Yassine Ben Zriouil
        </a>
        {view.screen !== 'privacy' && (
          <a href="#privacy" target="_blank" rel="noreferrer">
            Privacy
          </a>
        )}
      </footer>
    </div>
  );
}
