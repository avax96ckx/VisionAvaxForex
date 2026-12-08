import { useNavigate } from 'react-router-dom';
import NotificationCenter from '@/components/features/NotificationCenter';

export default function Notifications() {
  const navigate = useNavigate();
  return (
    <div className="min-h-screen bg-background">
      <NotificationCenter onClose={() => navigate('/')} />
    </div>
  );
}
