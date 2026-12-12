import homeStyles from '../home/home-preview.module.css';
import PreviewHeader, { PreviewPageTitle } from '../preview-header';
import ActivitiesCalendar from './activities-calendar';

export default function ActivitiesPreviewContent() {
  return (
    <div className={homeStyles.pageContent}>
      <PreviewHeader announcement="部队合照请提前到海雾村的部队小屋集合。">
        <PreviewPageTitle section="Events" title="活动广场" />
      </PreviewHeader>

      <ActivitiesCalendar />
    </div>
  );
}
