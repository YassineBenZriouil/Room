import { useOnline } from '../app/screen';
import Icon from './Icon';

/** The app itself opens without a connection, so it has to say that a call does not. */
export default function OfflineNote() {
  const online = useOnline();
  return (
    <div className="live" role="status">
      {!online && (
        <p className="notice notice-quiet">
          <Icon name="alert" />
          <span>You are offline. A call needs an internet connection.</span>
        </p>
      )}
    </div>
  );
}
