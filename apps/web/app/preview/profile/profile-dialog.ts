import home from '../home/home-preview.module.css';
import ticket from '../lotteries/tickets.module.css';
import s from './profile-dialog.module.css';

export const profileDialog = {
  className: [home.previewDialog, ticket.palette, s.dialog].join(' '),
  classNames: {
    container: s.sheet,
    header: s.header,
    title: s.title,
    close: s.close,
    body: s.body,
    footer: s.footer
  }
};
