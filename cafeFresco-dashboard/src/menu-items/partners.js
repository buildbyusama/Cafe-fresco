import { IconSpeakerphone } from '@tabler/icons-react';

// ==============================|| PARTNER PROGRAM MENU ITEMS ||============================== //

const partners = {
    id: 'partner-program',
    title: 'Marketing',
    caption: '',
    icon: IconSpeakerphone,
    type: 'group',
    children: [{ id: 'partners', title: 'Partner program', type: 'item', icon: IconSpeakerphone, url: '/admin/partners' }]
};

export default partners;
