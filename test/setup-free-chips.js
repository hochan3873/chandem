// npm test 에서만: 게임머니 친구 방의 하루 5만 원 한도(로그인 필요)를 끈다.
// 예전 테스트들은 손님이 게임머니 방에 앉는 것을 전제로 짜여 있어서. 한도 자체는 test/holdem-woncap.test.js 에서 켜고 시험한다.
process.env.CHANDEM_FREE_CHIPS = '1';
