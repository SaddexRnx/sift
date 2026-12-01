import { Link } from 'react-router-dom';
import { tr } from '../i18n.ts';

function Mark() {
  return (
    <span className='land-mark' aria-hidden='true'>
      <i /><i /><i /><i /><i />
    </span>
  );
}

export default function PublicFooter() {
  return (
    <footer className='land-footer public-footer'>
      <div className='land-footer-brand'>
        <Link className='land-brand' to='/' aria-label={tr('Sift home')}><Mark /><span className='land-wordmark'>Sift</span></Link>
        <p>{tr('A self-hosted job index, built to be read.')}</p>
      </div>
      <nav className='land-footer-links' aria-label={tr('Footer navigation')}>
        <Link to='/'>{tr('Home')}</Link>
        <Link to='/jobs'>{tr('Open roles')}</Link>
        <Link to='/updates'>{tr('Updates')}</Link>
        <Link to='/install'>{tr('Install')}</Link>
        <a href='https://github.com/SaddexRnx/sift' target='_blank' rel='noreferrer noopener'>GitHub</a>
      </nav>
      <div className='land-footer-meta'>
        <span>{tr('The index is shared. The pipeline is private.')}</span>
        <span>{tr('No account to read. No install to browse.')}</span>
        <span>
          <a href='https://github.com/SaddexRnx' target='_blank' rel='noreferrer noopener'>{tr('Built by SaddexRnx on GitHub')}</a>
        </span>
      </div>
    </footer>
  );
}
