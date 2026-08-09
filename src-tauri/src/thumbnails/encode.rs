use super::error::{self, CommandError};
use super::extractor::DecodedFrame;

const ZIGZAG: [usize; 64] = [
    0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20,
    13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59,
    52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63,
];

const LUMINANCE_QUANTIZATION: [u8; 64] = [
    16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56,
    14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113,
    92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99,
];

const CHROMINANCE_QUANTIZATION: [u8; 64] = [
    17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99, 99, 99,
    47, 66, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99,
    99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99,
];

pub fn encode_jpeg(frame: &DecodedFrame) -> Result<Vec<u8>, CommandError> {
    if frame.width == 0
        || frame.height == 0
        || frame.rgba.len() != frame.width as usize * frame.height as usize * 4
    {
        return Err(error::internal("cannot encode an invalid thumbnail frame"));
    }
    if frame.width > u16::MAX as u32 || frame.height > u16::MAX as u32 {
        return Err(error::internal("thumbnail dimensions exceed JPEG limits"));
    }

    let dc = HuffmanTable::new(
        &[0, 0, 0, 12, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
        &(0_u8..=11).collect::<Vec<_>>(),
    );
    let mut ac_values = Vec::with_capacity(178);
    ac_values.extend([0x00, 0xf0]);
    for run in 0..16_u8 {
        for size in 1..=11_u8 {
            ac_values.push((run << 4) | size);
        }
    }
    let ac = HuffmanTable::new(
        &[0, 2, 0, 0, 0, 0, 0, 0, 176, 0, 0, 0, 0, 0, 0, 0],
        &ac_values,
    );

    let mut output = Vec::with_capacity((frame.width * frame.height) as usize);
    write_marker(&mut output, 0xd8);
    write_app0(&mut output);
    write_quantization_table(&mut output, 0, &LUMINANCE_QUANTIZATION);
    write_quantization_table(&mut output, 1, &CHROMINANCE_QUANTIZATION);
    write_frame_header(&mut output, frame.width as u16, frame.height as u16);
    write_huffman_table(&mut output, 0, 0, &dc);
    write_huffman_table(&mut output, 1, 0, &ac);
    write_huffman_table(&mut output, 0, 1, &dc);
    write_huffman_table(&mut output, 1, 1, &ac);
    write_scan_header(&mut output);

    let mut bit_writer = BitWriter::default();
    let mut previous_dc = [0_i32; 3];
    for block_y in (0..frame.height).step_by(8) {
        for block_x in (0..frame.width).step_by(8) {
            for (component, previous) in previous_dc.iter_mut().enumerate() {
                let quantization = if component == 0 {
                    &LUMINANCE_QUANTIZATION
                } else {
                    &CHROMINANCE_QUANTIZATION
                };
                let mut coefficients = [0_i32; 64];
                dct_block(
                    frame,
                    block_x,
                    block_y,
                    component,
                    quantization,
                    &mut coefficients,
                );
                let difference = coefficients[0] - *previous;
                *previous = coefficients[0];
                encode_dc(&mut bit_writer, &dc, difference)?;
                encode_ac(&mut bit_writer, &ac, &coefficients)?;
            }
        }
    }
    bit_writer.finish(&mut output);
    write_marker(&mut output, 0xd9);
    Ok(output)
}

struct HuffmanTable {
    codes: [u16; 256],
    sizes: [u8; 256],
}

impl HuffmanTable {
    fn new(counts: &[u8; 16], values: &[u8]) -> Self {
        let mut table = Self {
            codes: [0; 256],
            sizes: [0; 256],
        };
        let mut code = 0_u16;
        let mut value_index = 0;
        for (length_index, count) in counts.iter().copied().enumerate() {
            let length = (length_index + 1) as u8;
            for _ in 0..count {
                let value = values[value_index] as usize;
                table.codes[value] = code;
                table.sizes[value] = length;
                code = code.wrapping_add(1);
                value_index += 1;
            }
            code <<= 1;
        }
        debug_assert_eq!(value_index, values.len());
        table
    }
}

#[derive(Default)]
struct BitWriter {
    accumulator: u32,
    bit_count: u8,
    bytes: Vec<u8>,
}

impl BitWriter {
    fn write_bits(&mut self, code: u16, code_size: u8, value: u16, value_size: u8) {
        self.push_bits(code, code_size);
        self.push_bits(value, value_size);
    }

    fn push_bits(&mut self, value: u16, bits: u8) {
        if bits == 0 {
            return;
        }
        self.accumulator = (self.accumulator << bits) | u32::from(value);
        self.bit_count += bits;
        while self.bit_count >= 8 {
            let shift = self.bit_count - 8;
            let byte = ((self.accumulator >> shift) & 0xff) as u8;
            self.bytes.push(byte);
            if byte == 0xff {
                self.bytes.push(0);
            }
            self.bit_count -= 8;
            if shift == 0 {
                self.accumulator = 0;
            } else {
                self.accumulator &= (1_u32 << shift) - 1;
            }
        }
    }

    fn finish(&mut self, output: &mut Vec<u8>) {
        if self.bit_count > 0 {
            let padding = 8 - self.bit_count;
            self.push_bits((1_u16 << padding) - 1, padding);
        }
        output.append(&mut self.bytes);
    }
}

fn dct_block(
    frame: &DecodedFrame,
    block_x: u32,
    block_y: u32,
    component: usize,
    quantization: &[u8; 64],
    output: &mut [i32; 64],
) {
    let mut samples = [[0_f64; 8]; 8];
    for y in 0..8_u32 {
        for x in 0..8_u32 {
            let source_x = (block_x + x).min(frame.width - 1);
            let source_y = (block_y + y).min(frame.height - 1);
            let index = ((source_y * frame.width + source_x) * 4) as usize;
            let alpha = frame.rgba[index + 3] as f64 / 255.0;
            let red = frame.rgba[index] as f64 * alpha + 255.0 * (1.0 - alpha);
            let green = frame.rgba[index + 1] as f64 * alpha + 255.0 * (1.0 - alpha);
            let blue = frame.rgba[index + 2] as f64 * alpha + 255.0 * (1.0 - alpha);
            samples[y as usize][x as usize] = match component {
                0 => 0.299 * red + 0.587 * green + 0.114 * blue - 128.0,
                1 => -0.168_736 * red - 0.331_264 * green + 0.5 * blue,
                _ => 0.5 * red - 0.418_688 * green - 0.081_312 * blue,
            };
        }
    }

    for v in 0..8 {
        for u in 0..8 {
            let mut sum = 0.0;
            for (y, row) in samples.iter().enumerate() {
                for (x, sample) in row.iter().enumerate() {
                    sum += *sample
                        * (((2 * x + 1) as f64 * u as f64 * std::f64::consts::PI) / 16.0).cos()
                        * (((2 * y + 1) as f64 * v as f64 * std::f64::consts::PI) / 16.0).cos();
                }
            }
            let scale_u = if u == 0 { 1.0 / 2.0_f64.sqrt() } else { 1.0 };
            let scale_v = if v == 0 { 1.0 / 2.0_f64.sqrt() } else { 1.0 };
            let coefficient = 0.25 * scale_u * scale_v * sum;
            let quantized = (coefficient / quantization[v * 8 + u] as f64).round();
            output[v * 8 + u] = quantized.clamp(-2047.0, 2047.0) as i32;
        }
    }
}

fn encode_dc(
    writer: &mut BitWriter,
    table: &HuffmanTable,
    difference: i32,
) -> Result<(), CommandError> {
    let category = coefficient_category(difference);
    let code_size = table.sizes[category as usize];
    if code_size == 0 {
        return Err(error::internal("JPEG DC Huffman table is incomplete"));
    }
    let amplitude = coefficient_bits(difference, category);
    writer.write_bits(
        table.codes[category as usize],
        code_size,
        amplitude,
        category,
    );
    Ok(())
}

fn encode_ac(
    writer: &mut BitWriter,
    table: &HuffmanTable,
    coefficients: &[i32; 64],
) -> Result<(), CommandError> {
    let mut run = 0_u8;
    for zigzag_index in 1..64 {
        let value = coefficients[ZIGZAG[zigzag_index]];
        if value == 0 {
            run += 1;
            if run == 16 {
                emit_symbol(writer, table, 0xf0)?;
                run = 0;
            }
            continue;
        }
        let category = coefficient_category(value);
        if category > 11 {
            return Err(error::internal(
                "JPEG AC coefficient exceeds the encoder table",
            ));
        }
        let symbol = (run << 4) | category;
        emit_symbol(writer, table, symbol)?;
        writer.write_bits(0, 0, coefficient_bits(value, category), category);
        run = 0;
    }
    if run > 0 {
        emit_symbol(writer, table, 0x00)?;
    }
    Ok(())
}

fn emit_symbol(
    writer: &mut BitWriter,
    table: &HuffmanTable,
    symbol: u8,
) -> Result<(), CommandError> {
    let size = table.sizes[symbol as usize];
    if size == 0 {
        return Err(error::internal("JPEG AC Huffman table is incomplete"));
    }
    writer.write_bits(table.codes[symbol as usize], size, 0, 0);
    Ok(())
}

fn coefficient_category(value: i32) -> u8 {
    if value == 0 {
        0
    } else {
        (32 - value.unsigned_abs().leading_zeros()) as u8
    }
}

fn coefficient_bits(value: i32, category: u8) -> u16 {
    if category == 0 {
        return 0;
    }
    if value >= 0 {
        value as u16
    } else {
        (value - 1 + (1_i32 << category)) as u16
    }
}

fn write_marker(output: &mut Vec<u8>, marker: u8) {
    output.extend([0xff, marker]);
}

fn write_segment(output: &mut Vec<u8>, marker: u8, payload: &[u8]) {
    write_marker(output, marker);
    output.extend_from_slice(&((payload.len() + 2) as u16).to_be_bytes());
    output.extend_from_slice(payload);
}

fn write_app0(output: &mut Vec<u8>) {
    write_segment(
        output,
        0xe0,
        &[b'J', b'F', b'I', b'F', 0, 1, 1, 0, 0, 1, 0, 1, 0, 0],
    );
}

fn write_quantization_table(output: &mut Vec<u8>, identifier: u8, table: &[u8; 64]) {
    let mut payload = Vec::with_capacity(65);
    payload.push(identifier);
    for index in ZIGZAG {
        payload.push(table[index]);
    }
    write_segment(output, 0xdb, &payload);
}

fn write_frame_header(output: &mut Vec<u8>, width: u16, height: u16) {
    let mut payload = Vec::with_capacity(15);
    payload.extend([8]);
    payload.extend_from_slice(&height.to_be_bytes());
    payload.extend_from_slice(&width.to_be_bytes());
    payload.extend([3, 1, 0x11, 0, 2, 0x11, 1, 3, 0x11, 1]);
    write_segment(output, 0xc0, &payload);
}

fn write_huffman_table(output: &mut Vec<u8>, class: u8, identifier: u8, table: &HuffmanTable) {
    let (counts, values) = if class == 0 {
        (
            [0, 0, 0, 12, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
            (0_u8..=11).collect::<Vec<_>>(),
        )
    } else {
        let mut values = vec![0x00, 0xf0];
        for run in 0..16_u8 {
            for size in 1..=11_u8 {
                values.push((run << 4) | size);
            }
        }
        ([0, 2, 0, 0, 0, 0, 0, 0, 176, 0, 0, 0, 0, 0, 0, 0], values)
    };
    let mut payload = Vec::with_capacity(1 + 16 + values.len());
    payload.push((class << 4) | identifier);
    payload.extend(counts);
    payload.extend(values);
    write_segment(output, 0xc4, &payload);
    let _ = table;
}

fn write_scan_header(output: &mut Vec<u8>) {
    write_segment(output, 0xda, &[3, 1, 0x00, 2, 0x11, 3, 0x11, 0, 63, 0]);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::thumbnails::cache::jpeg_dimensions;

    #[test]
    fn encoder_writes_a_dimensioned_jpeg() {
        let frame = DecodedFrame::new(2, 1, vec![255, 0, 0, 255, 0, 255, 0, 255]).unwrap();
        let encoded = encode_jpeg(&frame).unwrap();
        assert_eq!(encoded.first().copied(), Some(0xff));
        assert_eq!(encoded.last().copied(), Some(0xd9));
        assert_eq!(jpeg_dimensions(&encoded), Some((2, 1)));
    }
}
