import { useDropImport } from '../../hooks/useDropImport';
import { Icon } from '../../lib/icons';

/**
 * Full-viewport hint shown while a file hovers the reader's header or bottom
 * bar; dropping imports it in a new tab (see useDropImport). Mount once in
 * ReaderPage — the hook installs the drop zones for as long as it lives.
 */
export default function DropImportOverlay() {
    const hovering = useDropImport();
    if (!hovering) return null;
    return (
        <div className="drop-import-overlay" aria-hidden="true">
            <Icon name="books" size={22} />
            &nbsp; Drop to import — opens in a new tab
        </div>
    );
}
