package com.example.scoreboard

import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min

/** 앱이 화면을 혼자 쓰고 있을 때의 자리. 휴대폰을 돌려도 바뀌지 않는다. */
val EVERYWHERE = Box(0, 0, Int.MAX_VALUE, Int.MAX_VALUE)

/** 글자를 키운 만큼 창도 키울 배율. 창 안에서는 스크롤할 수 없으므로 함께 키우고, 화면에 들어가지 않을 만큼은 키우지 않는다. */
fun fitScale(font: Float, width: Int, height: Int, room: Box) =
    min(max(1f, font), min(room.width.toFloat() / width, room.height.toFloat() / height))

/** 화면 화소로 나타낸 자리 */
data class Box(val left: Int, val top: Int, val right: Int, val bottom: Int) {
    val width get() = right - left
    val height get() = bottom - top

    private fun shared(other: Box) =
        max(0, min(right, other.right) - max(left, other.left)).toLong() * max(0, min(bottom, other.bottom) - max(top, other.top))

    fun at(x: Int, y: Int) = Box(x, y, x + width, y + height)

    /** 크기는 그대로 두고 화면 안으로 옮긴다. */
    fun inside(screen: Box) = at(
        max(screen.left, min(left, screen.right - width)),
        max(screen.top, min(top, screen.bottom - height)),
    )

    fun covers(other: Box) = left <= other.left && top <= other.top && right >= other.right && bottom >= other.bottom

    /** 누를 때마다 옮겨 갈 다음 구석. board를 가리지 않는 구석만 차례로 돌고, 그런 구석이 없으면 가장 덜 가리는 곳으로 간다. */
    fun nextCorner(room: Box, board: Box?): Box {
        val right = room.right - width
        val bottom = room.bottom - height
        val corners = listOf(at(room.left, room.top), at(right, room.top), at(right, bottom), at(room.left, bottom)).distinct()
        val here = corners.indices.minBy { abs(corners[it].left - left) + abs(corners[it].top - top) }
        val inTurn = corners.drop(here + 1) + corners.take(here + 1)
        return inTurn.minBy { if (board == null) 0 else it.shared(board) }
    }

    /** "x,y,너비,높이"로 적은 비율에 해당하는 자리. 읽을 수 없는 값이면 null */
    fun part(share: String?): Box? {
        val (x, y, across, down) = share?.split(",")?.mapNotNull(String::toFloatOrNull)?.takeIf { it.size == 4 && it.all(Float::isFinite) } ?: return null
        fun low(at: Float, size: Int) = floor(at * size).toInt().coerceIn(0, size)
        fun high(at: Float, size: Int) = ceil(at * size).toInt().coerceIn(0, size)
        return Box(low(x, width), low(y, height), high(x + across, width), high(y + down, height)).takeIf { it.width > 0 && it.height > 0 }
    }
}

/** 화면 크기마다 창을 놓아 둔 자리. 휴대폰을 돌렸다가 되돌리면 놓았던 자리로 돌아간다. */
class Spots {
    private val known = HashMap<Box, Box>()

    fun keep(screen: Box, place: Box) = place.also { known[screen] = it }

    /** 이 화면에서 window가 갈 자리. 처음 보는 크기면 지금 자리에서 화면 안으로만 옮긴다. */
    fun find(screen: Box, window: Box, room: Box): Box {
        val last = known[screen] ?: window
        return keep(screen, window.at(last.left, last.top).inside(room))
    }
}
