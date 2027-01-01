import type { SamplePassage, StarterPack } from './types.ts';

export const STARTER_PACKS: StarterPack[] = [
  {
    id: 'n5-core', title: 'Bắt đầu N5 · 10 chữ đầu tiên',
    subtitle: 'Làm quen với những chữ thường gặp trong ngày tháng, số đếm và tên nước.',
    chars: '日一国人年大十二本中',
  },
  {
    id: 'phonetic-top', title: 'Họ âm On chuẩn · 青·古·令',
    subtitle: 'Tìm phần chung và thử đoán âm On của từng chữ trong ba họ.',
    chars: '青清晴精請古固湖令冷',
  },
  {
    id: 'confusable-core', title: 'Phân biệt cặp dễ nhầm',
    subtitle: 'So sánh vị trí, độ dài của nét và phần bên trái mỗi chữ.',
    chars: '待持特時未末人入大太',
  },
];

export const SAMPLE_PASSAGES: SamplePassage[] = [
  {
    id: 'school', level: 'N5', title: 'Một ngày ở trường',
    text: '毎朝八時に学校へ行きます。昼は友だちとお弁当を食べます。三時に家に帰ります。',
    translation: 'Sáng nào tôi cũng đến trường lúc tám giờ. Buổi trưa, tôi ăn cơm hộp cùng bạn bè. Ba giờ chiều tôi về nhà.',
  },
  {
    id: 'train', level: 'N4', title: 'Chuyến tàu buổi sáng',
    text: '今朝はいつもより早く家を出たので、一本早い電車に乗れました。席が空いていたので、会社に着くまで本を読みました。',
    translation: 'Sáng nay tôi ra khỏi nhà sớm nên kịp lên chuyến tàu ngay trước chuyến thường đi. Có ghế trống nên tôi ngồi đọc sách suốt đường đến công ty.',
  },
  {
    id: 'reading', level: 'N3', title: 'Giữ thói quen đọc sách',
    text: '仕事が忙しくなってから、本を読む時間がなかなか取れなくなった。そこで、寝る前に少なくとも一ページは読むことにした。短い時間でも、毎日続けているうちに、読書が楽しみになってきた。',
    translation: 'Từ khi công việc trở nên bận rộn, tôi khó thu xếp được thời gian đọc sách. Tôi quyết định đọc ít nhất một trang trước khi ngủ. Mỗi ngày chỉ đọc một lát, vậy mà dần dần tôi lại thấy mong đến giờ đọc sách.',
  },
];
